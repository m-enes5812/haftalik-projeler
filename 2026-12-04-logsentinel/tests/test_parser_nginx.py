from __future__ import annotations

from datetime import UTC, datetime

from logsentinel.parsers import ParseContext
from logsentinel.parsers.nginx import NginxParser

parser = NginxParser()

LINE = (
    '203.0.113.200 - - [03/Dec/2026:13:08:00 +0300] "GET /api/products?id=1%27%20UNION'
    '%20SELECT%201-- HTTP/1.1" 500 512 "https://ornek.com/" "Mozilla/5.0 (X11)"'
)


def test_combined_format(ctx: ParseContext) -> None:
    event = parser.parse_line(LINE, 3, ctx)
    assert event is not None
    assert event.source == "nginx"
    assert event.timestamp == datetime(2026, 12, 3, 10, 8, 0, tzinfo=UTC)
    f = event.fields
    assert f["src_ip"] == "203.0.113.200"
    assert f["method"] == "GET"
    assert f["status"] == 500
    assert f["bytes"] == 512
    assert f["referrer"] == "https://ornek.com/"
    assert f["user_agent"] == "Mozilla/5.0 (X11)"
    assert f["path"] == "/api/products?id=1%27%20UNION%20SELECT%201--"
    assert f["path_decoded"] == "/api/products?id=1' UNION SELECT 1--"


def test_double_encoded_path_is_fully_decoded(ctx: ParseContext) -> None:
    line = (
        '1.2.3.4 - - [03/Dec/2026:13:00:00 +0000] "GET /a/..%252f..%252fetc HTTP/1.1" 400 0 "-" "x"'
    )
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.fields["path_decoded"] == "/a/../../etc"


def test_common_log_format_without_referrer_and_agent(ctx: ParseContext) -> None:
    line = '1.2.3.4 - bob [03/Dec/2026:13:00:00 +0000] "POST /login HTTP/1.1" 401 -'
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.fields["remote_user"] == "bob"
    assert event.fields["bytes"] == 0
    assert event.fields["user_agent"] == ""


def test_malformed_request_keeps_raw_request_as_path(ctx: ParseContext) -> None:
    line = '1.2.3.4 - - [03/Dec/2026:13:00:00 +0000] "\\x16\\x03\\x01\\x00" 400 157 "-" "-"'
    event = parser.parse_line(line, 1, ctx)
    assert event is not None
    assert event.fields["method"] == ""
    assert event.fields["path"] == "\\x16\\x03\\x01\\x00"


def test_invalid_lines(ctx: ParseContext) -> None:
    assert parser.parse_line("not a log line", 1, ctx) is None
    bad_date = '1.2.3.4 - - [99/Foo/2026:13:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "-"'
    assert parser.parse_line(bad_date, 1, ctx) is None


def test_sniff() -> None:
    assert parser.sniff(LINE)
    assert not parser.sniff("Dec  3 09:00:01 web01 sshd[1]: hello")
