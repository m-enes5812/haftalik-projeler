"""Windows olay logu ayrıştırıcısı (satır başına bir JSON nesnesi, JSONL).

İki yaygın dışa aktarım biçimi desteklenir:

1. ``evtx_dump -o jsonl`` çıktısı::

       {"Event": {"System": {"EventID": 4625, "TimeCreated": {"#attributes":
        {"SystemTime": "2026-12-03T08:00:01Z"}}, "Computer": "WS01", ...},
        "EventData": {"TargetUserName": "admin", "IpAddress": "10.0.0.5", ...}}}

2. Düz biçim (ör. ``Get-WinEvent`` + ``ConvertTo-Json -Compress``)::

       {"EventID": 4625, "TimeCreated": "2026-12-03T08:00:01Z", "Computer": "WS01",
        "TargetUserName": "admin", "IpAddress": "10.0.0.5"}

Orijinal EventData alan adları korunur (Sigma kuralları bu adları kullanır); ayrıca
diğer kaynaklarla ortak ``user``, ``src_ip``, ``event_id`` alanları eklenir.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any

from logsentinel.models import FieldValue, LogEvent
from logsentinel.parsers.base import ParseContext, Parser

_DOTNET_DATE = re.compile(r"^/Date\((?P<ms>-?\d+)\)/$")
_EMPTY_VALUES = {"-", ""}


class WindowsEventParser(Parser):
    name = "windows"

    def sniff(self, line: str) -> bool:
        stripped = line.lstrip()
        return stripped.startswith("{") and ("EventID" in stripped or '"Id"' in stripped)

    def parse_line(self, line: str, line_no: int, ctx: ParseContext) -> LogEvent | None:
        try:
            doc = json.loads(line)
        except json.JSONDecodeError:
            return None
        if not isinstance(doc, dict):
            return None

        system, data = _split_document(doc)
        event_id = _as_int(system.get("EventID", system.get("Id")))
        ts = _parse_time(system.get("TimeCreated"))
        if event_id is None or ts is None:
            return None

        fields: dict[str, FieldValue] = {}
        for key, value in data.items():
            scalar = _scalar(value)
            if scalar is not None:
                fields[key] = scalar
        fields["event_id"] = event_id
        for key, name in (("Computer", "computer"), ("Channel", "channel")):
            value = _scalar(system.get(key))
            if value is not None:
                fields[name] = value
        provider = system.get("Provider")
        if isinstance(provider, dict):
            provider = provider.get("#attributes", {}).get("Name")
        if provider is not None and (scalar := _scalar(provider)) is not None:
            fields["provider"] = scalar

        _add_normalized(fields)
        return LogEvent(
            timestamp=ts, source="windows", fields=fields, raw=line, file=ctx.file, line_no=line_no
        )


def _split_document(doc: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    event = doc.get("Event")
    if isinstance(event, dict):
        system = event.get("System") or {}
        data = event.get("EventData") or {}
        if isinstance(system, dict) and isinstance(data, dict):
            return system, data
        return {}, {}
    # Düz biçim: sistem ve veri alanları aynı seviyede.
    return doc, doc


def _parse_time(value: Any) -> datetime | None:
    if isinstance(value, dict):
        value = value.get("#attributes", {}).get("SystemTime")
    if not isinstance(value, str):
        return None
    if m := _DOTNET_DATE.match(value):
        return datetime.fromtimestamp(int(m["ms"]) / 1000, tz=UTC)
    try:
        ts = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return ts if ts.tzinfo else ts.replace(tzinfo=UTC)


def _scalar(value: Any) -> FieldValue | None:
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, int):
        return value
    if isinstance(value, (str, float)):
        return str(value)
    return None


def _as_int(value: Any) -> int | None:
    if isinstance(value, dict):  # evtx_dump bazen {"#text": 4625, "#attributes": {...}} yazar
        value = value.get("#text")
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _add_normalized(fields: dict[str, FieldValue]) -> None:
    user = fields.get("TargetUserName")
    if user is not None and str(user) not in _EMPTY_VALUES:
        fields["user"] = user
    ip = fields.get("IpAddress")
    if ip is not None and str(ip) not in _EMPTY_VALUES:
        fields["src_ip"] = ip
    if "LogonType" in fields:
        logon_type = _as_int(fields["LogonType"])
        if logon_type is not None:
            fields["logon_type"] = logon_type
