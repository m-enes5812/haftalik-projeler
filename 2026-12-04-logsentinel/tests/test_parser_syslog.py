from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest

from logsentinel.parsers import ParseContext
from logsentinel.parsers.syslog import SyslogParser

parser = SyslogParser()


def parse(line: str, ctx: ParseContext):  # type: ignore[no-untyped-def]
    event = parser.parse_line(line, 7, ctx)
    assert event is not None, line
    return event


def test_failed_password_for_invalid_user(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 09:00:01 web01 sshd[1234]: Failed password for invalid user admin "
        "from 203.0.113.45 port 50123 ssh2",
        ctx,
    )
    assert event.source == "auth"
    assert event.timestamp == datetime(2026, 12, 3, 9, 0, 1, tzinfo=UTC)
    assert event.fields["action"] == "failed_login"
    assert event.fields["user"] == "admin"
    assert event.fields["invalid_user"] == "true"
    assert event.fields["src_ip"] == "203.0.113.45"
    assert event.fields["src_port"] == 50123
    assert event.fields["host"] == "web01"
    assert event.line_no == 7


def test_failed_publickey_for_existing_user(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 09:00:01 web01 sshd[1]: Failed publickey for root from 2001:db8::1 port 22 ssh2",
        ctx,
    )
    assert event.fields["method"] == "publickey"
    assert event.fields["invalid_user"] == "false"
    assert event.fields["src_ip"] == "2001:db8::1"


def test_accepted_login(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 09:02:05 web01 sshd[7100]: Accepted password for root from 203.0.113.45 "
        "port 50999 ssh2",
        ctx,
    )
    assert event.fields["action"] == "accepted_login"
    assert event.fields["method"] == "password"
    assert event.fields["user"] == "root"


def test_invalid_user_with_and_without_port(ctx: ParseContext) -> None:
    with_port = parse(
        "Dec  3 10:10:00 h sshd[1]: Invalid user oracle from 198.51.100.23 port 41000", ctx
    )
    assert with_port.fields == {
        "action": "invalid_user",
        "user": "oracle",
        "src_ip": "198.51.100.23",
        "src_port": 41000,
        "host": "h",
        "program": "sshd",
    }
    without = parse("Dec  3 10:10:00 h sshd[1]: Invalid user test from 198.51.100.23", ctx)
    assert "src_port" not in without.fields


def test_max_auth_attempts(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 11:06:00 web01 sshd[7402]: error: maximum authentication attempts exceeded "
        "for root from 203.0.113.45 port 52000 ssh2 [preauth]",
        ctx,
    )
    assert event.fields["action"] == "max_auth_exceeded"
    assert event.fields["user"] == "root"


def test_sudo_command_separates_invoker_and_target(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 11:05:00 web01 sudo[7401]:     enes : TTY=pts/0 ; PWD=/home/enes ; "
        "USER=root ; COMMAND=/bin/bash",
        ctx,
    )
    assert event.fields["action"] == "sudo_command"
    assert event.fields["user"] == "enes"
    assert event.fields["target_user"] == "root"
    assert event.fields["command"] == "/bin/bash"
    assert event.fields["tty"] == "pts/0"


def test_sudo_auth_failure(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 11:00:00 web01 sudo[7400]:   deploy : 3 incorrect password attempts ; "
        "TTY=pts/2 ; PWD=/home/deploy ; USER=root ; COMMAND=/bin/su",
        ctx,
    )
    assert event.fields["action"] == "sudo_auth_failure"
    assert event.fields["user"] == "deploy"
    assert "incorrect password" in str(event.fields["detail"])


def test_sudo_session_line_is_skipped(ctx: ParseContext) -> None:
    line = "Dec  3 11:05:00 web01 sudo[1]: pam_unix(sudo:session): session opened for user root"
    assert parser.parse_line(line, 1, ctx) is None


def test_account_changes(ctx: ParseContext) -> None:
    created = parse(
        "Dec  3 09:04:05 web01 useradd[7200]: new user: name=sysupdate, UID=1002, GID=1002, "
        "home=/home/sysupdate, shell=/bin/bash, from=/dev/pts/1",
        ctx,
    )
    assert created.fields["action"] == "user_created"
    assert created.fields["user"] == "sysupdate"
    assert created.fields["uid"] == 1002

    added = parse("Dec  3 09:04:10 web01 usermod[1]: add 'sysupdate' to group 'sudo'", ctx)
    assert (added.fields["action"], added.fields["group"]) == ("group_member_added", "sudo")
    # Aynı işlemin gshadow satırı ikinci bir olay üretmemeli (bulgu ikilenmesin).
    shadow = "Dec  3 09:04:10 web01 usermod[1]: add 'sysupdate' to shadow group 'sudo'"
    assert parser.parse_line(shadow, 8, ctx) is None

    gpasswd = parse("Dec  3 09:04:10 web01 gpasswd[1]: user eve added by root to group wheel", ctx)
    assert gpasswd.fields["group"] == "wheel"
    assert gpasswd.fields["actor"] == "root"


def test_ufw_block_with_iso_timestamp(ctx: ParseContext) -> None:
    event = parse(
        "2026-12-03T12:00:00.500000+00:00 web01 kernel: [12345.678] [UFW BLOCK] IN=eth0 OUT= "
        "MAC=52:54:00 SRC=198.51.100.77 DST=10.0.0.5 LEN=44 PROTO=TCP SPT=40022 DPT=22 "
        "WINDOW=1024 SYN URGP=0",
        ctx,
    )
    assert event.source == "firewall"
    assert event.timestamp == datetime(2026, 12, 3, 12, 0, 0, 500000, tzinfo=UTC)
    assert event.fields["fw_action"] == "block"
    assert event.fields["src_ip"] == "198.51.100.77"
    assert event.fields["dst_port"] == 22
    assert event.fields["proto"] == "tcp"


def test_plain_iptables_log_without_ufw_prefix(ctx: ParseContext) -> None:
    event = parse(
        "Dec  3 12:00:00 fw kernel: IPTABLES-DROP: IN=eth0 SRC=192.0.2.1 DST=10.0.0.1 "
        "PROTO=ICMP TYPE=8",
        ctx,
    )
    assert event.fields["fw_action"] == "log"
    assert "dst_port" not in event.fields


def test_iso_timestamp_without_offset_uses_context_timezone() -> None:
    istanbul = timezone(timedelta(hours=3))
    ctx = ParseContext(file="x", year=2026, tz=istanbul)
    event = parse("2026-12-03T12:00:00 web01 sshd[1]: Invalid user x from 192.0.2.1 port 1", ctx)
    assert event.timestamp.utcoffset() == timedelta(hours=3)


def test_traditional_timestamp_uses_context_timezone_and_year() -> None:
    ctx = ParseContext(file="x", year=2025, tz=timezone(timedelta(hours=3)))
    event = parse("Mar 15 10:00:00 h sshd[1]: Invalid user x from 192.0.2.1", ctx)
    assert event.timestamp == datetime(2025, 3, 15, 7, 0, tzinfo=UTC)


def test_year_rolls_over_from_december_to_january(ctx: ParseContext) -> None:
    dec = parse("Dec 31 23:59:59 h sshd[1]: Invalid user x from 192.0.2.1", ctx)
    jan = parse("Jan  1 00:00:05 h sshd[1]: Invalid user x from 192.0.2.1", ctx)
    assert dec.timestamp.year == 2026
    assert jan.timestamp.year == 2027
    assert jan.timestamp - dec.timestamp == timedelta(seconds=6)


@pytest.mark.parametrize(
    "line",
    [
        "",
        "tamamen alakasız bir satır",
        "Dec  3 09:00:01 web01 CRON[1]: pam_unix(cron:session): session opened for user root",
        "Dec  3 09:00:01 web01 sshd[1]: Connection closed by 192.0.2.1 port 22 [preauth]",
        "Dec  3 09:00:01 web01 kernel: [1.0] usb 1-1: new high-speed USB device",
    ],
)
def test_unrecognized_lines_return_none(line: str, ctx: ParseContext) -> None:
    assert parser.parse_line(line, 1, ctx) is None


def test_sniff() -> None:
    assert parser.sniff("Dec  3 09:00:01 web01 sshd[1]: hello")
    assert parser.sniff("2026-12-03T09:00:01+03:00 web01 sshd[1]: hello")
    assert not parser.sniff('{"EventID": 1}')
