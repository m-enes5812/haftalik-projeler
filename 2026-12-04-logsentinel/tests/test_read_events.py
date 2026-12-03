from __future__ import annotations

import gzip
from datetime import UTC
from pathlib import Path

import pytest

from logsentinel.parsers import UnknownFormatError, detect_parser, get_parser, read_events
from tests.conftest import SAMPLES


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("auth.log", "syslog"),
        ("ufw.log", "syslog"),
        ("access.log", "nginx"),
        ("security.jsonl", "windows"),
    ],
)
def test_detects_sample_formats(name: str, expected: str) -> None:
    lines = (SAMPLES / "attack" / name).read_text(encoding="utf-8").splitlines()[:50]
    assert detect_parser(lines).name == expected


def test_unknown_format_raises() -> None:
    with pytest.raises(UnknownFormatError):
        detect_parser(["merhaba dünya", "", "bu bir log değil"])


def test_get_parser_rejects_unknown_name() -> None:
    with pytest.raises(ValueError, match="bilinmeyen biçim"):
        get_parser("csv")


def test_read_events_counts_skipped_lines(tmp_path: Path) -> None:
    log = tmp_path / "auth.log"
    log.write_text(
        "Dec  3 09:00:01 h sshd[1]: Invalid user a from 192.0.2.1\n"
        "\n"
        "Dec  3 09:00:02 h CRON[1]: bir şey\n"
        "Dec  3 09:00:03 h sshd[1]: Invalid user b from 192.0.2.1\n",
        encoding="utf-8",
    )
    events, stats = read_events(log, "auto", 2026, UTC)
    assert [e.fields["user"] for e in events] == ["a", "b"]
    assert [e.line_no for e in events] == [1, 4]
    assert (stats.parser, stats.lines_total, stats.events, stats.skipped) == ("syslog", 3, 2, 1)


def test_read_events_supports_gzip_rotated_logs(tmp_path: Path) -> None:
    log = tmp_path / "auth.log.2.gz"
    with gzip.open(log, "wt", encoding="utf-8") as fh:
        fh.write("Dec  3 09:00:01 h sshd[1]: Invalid user a from 192.0.2.1\n")
    events, stats = read_events(log, "auto", 2026, UTC)
    assert len(events) == 1
    assert stats.parser == "syslog"


def test_explicit_format_skips_detection(tmp_path: Path) -> None:
    log = tmp_path / "x.log"
    log.write_text("Dec  3 09:00:01 h sshd[1]: Invalid user a from 192.0.2.1\n", encoding="utf-8")
    events, stats = read_events(log, "nginx", 2026, UTC)
    assert events == []
    assert stats.skipped == 1
