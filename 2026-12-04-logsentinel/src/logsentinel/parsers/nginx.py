"""Nginx/Apache "combined" erişim logu ayrıştırıcısı."""

from __future__ import annotations

import re
from datetime import datetime
from urllib.parse import unquote_plus

from logsentinel.models import FieldValue, LogEvent
from logsentinel.parsers.base import ParseContext, Parser

# Nginx, istek satırındaki çift tırnağı \x22 olarak kaçırdığı için [^"]* güvenli.
_COMBINED = re.compile(
    r'^(?P<ip>\S+) \S+ (?P<remote_user>\S+) \[(?P<ts>[^\]]+)\] "(?P<request>[^"]*)" '
    r'(?P<status>\d{3}) (?P<bytes>\d+|-)(?: "(?P<referrer>[^"]*)" "(?P<ua>[^"]*)")?'
)
_TS_FORMAT = "%d/%b/%Y:%H:%M:%S %z"


class NginxParser(Parser):
    name = "nginx"

    def sniff(self, line: str) -> bool:
        return bool(_COMBINED.match(line))

    def parse_line(self, line: str, line_no: int, ctx: ParseContext) -> LogEvent | None:
        m = _COMBINED.match(line)
        if not m:
            return None
        try:
            ts = datetime.strptime(m["ts"], _TS_FORMAT)
        except ValueError:
            return None

        method, path, protocol = _split_request(m["request"])
        fields: dict[str, FieldValue] = {
            "src_ip": m["ip"],
            "remote_user": m["remote_user"],
            "method": method,
            "path": path,
            # Saldırı yükleri genelde URL kodlu gelir (%27, %20...). Kurallar çözülmüş
            # hali üzerinde çalışabilsin diye ayrı bir alan tutuyoruz.
            "path_decoded": _decode(path),
            "protocol": protocol,
            "status": int(m["status"]),
            "bytes": 0 if m["bytes"] == "-" else int(m["bytes"]),
            "referrer": m["referrer"] or "",
            "user_agent": m["ua"] or "",
        }
        return LogEvent(
            timestamp=ts, source="nginx", fields=fields, raw=line, file=ctx.file, line_no=line_no
        )


def _split_request(request: str) -> tuple[str, str, str]:
    parts = request.split(" ")
    if len(parts) == 3:
        return parts[0], parts[1], parts[2]
    # Bozuk/ikili istekler (ör. HTTP portuna TLS el sıkışması): ham hali yol olarak sakla.
    return "", request, ""


def _decode(path: str) -> str:
    # Çift kodlamayı da (ör. %252e) yakalamak için iki tur çözüyoruz.
    once = unquote_plus(path, errors="replace")
    return unquote_plus(once, errors="replace")
