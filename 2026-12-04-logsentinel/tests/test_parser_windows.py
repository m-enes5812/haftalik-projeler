from __future__ import annotations

import json
from datetime import UTC, datetime

import pytest

from logsentinel.parsers import ParseContext
from logsentinel.parsers.windows import WindowsEventParser

parser = WindowsEventParser()


def evtx_dump(event_id: object, data: dict[str, object], **system: object) -> str:
    sys_part: dict[str, object] = {
        "Provider": {"#attributes": {"Name": "Microsoft-Windows-Security-Auditing"}},
        "EventID": event_id,
        "TimeCreated": {"#attributes": {"SystemTime": "2026-12-03T14:00:00.123456Z"}},
        "Computer": "WS01",
        "Channel": "Security",
    }
    sys_part.update(system)
    return json.dumps({"Event": {"System": sys_part, "EventData": data}})


def test_evtx_dump_shape(ctx: ParseContext) -> None:
    line = evtx_dump(
        4625,
        {"TargetUserName": "admin", "IpAddress": "203.0.113.80", "LogonType": 3, "IpPort": "-"},
    )
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.source == "windows"
    assert event.timestamp == datetime(2026, 12, 3, 14, 0, 0, 123456, tzinfo=UTC)
    f = event.fields
    assert f["event_id"] == 4625
    assert f["TargetUserName"] == "admin"
    assert f["user"] == "admin"
    assert f["src_ip"] == "203.0.113.80"
    assert f["logon_type"] == 3
    assert f["computer"] == "WS01"
    assert f["channel"] == "Security"
    assert f["provider"] == "Microsoft-Windows-Security-Auditing"


def test_event_id_with_attributes(ctx: ParseContext) -> None:
    line = evtx_dump({"#text": 7045, "#attributes": {"Qualifiers": 16384}}, {"ServiceName": "x"})
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.fields["event_id"] == 7045


def test_flat_powershell_export_with_dotnet_date(ctx: ParseContext) -> None:
    line = json.dumps(
        {
            "Id": 4720,
            "TimeCreated": "/Date(1796313600000)/",
            "Computer": "WS01",
            "TargetUserName": "helpdesk2",
            "IpAddress": "-",
            "Enabled": True,
            "Nested": {"ignored": 1},
        }
    )
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.fields["event_id"] == 4720
    assert event.timestamp == datetime.fromtimestamp(1796313600, tz=UTC)
    assert event.fields["user"] == "helpdesk2"
    assert "src_ip" not in event.fields  # "-" anlamlı bir adres değil
    assert event.fields["Enabled"] == "true"
    assert "Nested" not in event.fields


def test_naive_iso_time_is_treated_as_utc(ctx: ParseContext) -> None:
    line = json.dumps({"EventID": 1102, "TimeCreated": "2026-12-03T14:10:00"})
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.timestamp.tzinfo is not None


@pytest.mark.parametrize(
    "line",
    [
        "{bozuk json",
        "[1, 2, 3]",
        json.dumps({"EventID": 4625}),
        json.dumps({"EventID": "yok", "TimeCreated": "2026-12-03T14:10:00Z"}),
        json.dumps({"EventID": 4625, "TimeCreated": "dün"}),
        json.dumps({"EventID": 4625, "TimeCreated": 12345}),
        json.dumps({"Event": {"System": "x", "EventData": {}}}),
    ],
)
def test_invalid_documents_are_skipped(line: str, ctx: ParseContext) -> None:
    assert parser.parse_line(line, 1, ctx) is None


def test_sniff() -> None:
    assert parser.sniff(evtx_dump(1, {}))
    assert parser.sniff('{"Id": 4624}')
    assert not parser.sniff('{"foo": 1}')
