from __future__ import annotations

import json
from datetime import UTC, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
import typer
from rich.console import Console
from typer.testing import CliRunner

from logsentinel import __version__, cli
from logsentinel.cli import EXIT_ERROR, EXIT_FINDINGS, app, parse_tz
from tests.conftest import SAMPLES

runner = CliRunner()
ATTACK = str(SAMPLES / "attack")
BENIGN = str(SAMPLES / "benign")


@pytest.fixture(autouse=True)
def wide_console(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tablolar dar test terminalinde kısaltılmasın diye geniş konsol kullan."""
    monkeypatch.setattr(cli, "console", Console(width=240))


def test_scan_attack_writes_reports(tmp_path: Path) -> None:
    json_path = tmp_path / "r.json"
    html_path = tmp_path / "r.html"
    result = runner.invoke(
        app,
        ["scan", ATTACK, "--year", "2026", "--json", str(json_path), "--html", str(html_path)],
    )
    assert result.exit_code == 0, result.output
    assert "ssh-brute-force" in result.output
    data = json.loads(json_path.read_text(encoding="utf-8"))
    assert data["summary"]["findings"] > 0
    assert html_path.read_text(encoding="utf-8").count("<details") == data["summary"]["findings"]


def test_fail_on_threshold_sets_exit_code() -> None:
    result = runner.invoke(app, ["scan", ATTACK, "--year", "2026", "--quiet", "--fail-on", "high"])
    assert result.exit_code == EXIT_FINDINGS


def test_benign_scan_passes_fail_on() -> None:
    result = runner.invoke(app, ["scan", BENIGN, "--year", "2026", "--fail-on", "low"])
    assert result.exit_code == 0, result.output


def test_explicit_format_option() -> None:
    result = runner.invoke(
        app, ["scan", str(SAMPLES / "attack" / "access.log"), "-f", "nginx", "-q", "--year", "2026"]
    )
    assert result.exit_code == 0


@pytest.mark.parametrize(
    "args",
    [
        ["scan", ATTACK, "--format", "csv"],
        ["scan", ATTACK, "--tz", "Mars/Olympus"],
        ["scan", ATTACK, "--min-severity", "çok"],
    ],
)
def test_bad_options_are_usage_errors(args: list[str]) -> None:
    result = runner.invoke(app, args)
    assert result.exit_code == 2


def test_missing_path_is_error(tmp_path: Path) -> None:
    result = runner.invoke(app, ["scan", str(tmp_path / "yok.log")])
    assert result.exit_code == EXIT_ERROR


def test_broken_custom_rule_is_error(tmp_path: Path) -> None:
    (tmp_path / "bozuk.yml").write_text("id: x\ntitle: abc\n", encoding="utf-8")
    result = runner.invoke(app, ["scan", ATTACK, "--rules", str(tmp_path)])
    assert result.exit_code == EXIT_ERROR


def test_no_rules_is_error(tmp_path: Path) -> None:
    result = runner.invoke(app, ["scan", ATTACK, "--no-builtin", "--rules", str(tmp_path)])
    assert result.exit_code == EXIT_ERROR


def test_custom_rule_only(tmp_path: Path) -> None:
    (tmp_path / "ozel.yml").write_text(
        "id: any-root\ntitle: Root ile ilgili her şey\nseverity: low\nlogsource: auth\n"
        "mitre: [T1078]\ndetection:\n  sel: {user: root}\n  condition: sel\n",
        encoding="utf-8",
    )
    json_path = tmp_path / "r.json"
    result = runner.invoke(
        app,
        [
            "scan",
            ATTACK,
            "--no-builtin",
            "-r",
            str(tmp_path),
            "-q",
            "--year",
            "2026",
            "--json",
            str(json_path),
        ],
    )
    assert result.exit_code == 0, result.output
    data = json.loads(json_path.read_text(encoding="utf-8"))
    assert {f["rule_id"] for f in data["findings"]} == {"any-root"}


def test_rules_list_and_validate(tmp_path: Path) -> None:
    listed = runner.invoke(app, ["rules", "list"])
    assert listed.exit_code == 0
    assert "win-security-log-cleared" in listed.output

    valid = runner.invoke(
        app, ["rules", "validate", str(SAMPLES.parent / "src" / "logsentinel" / "builtin_rules")]
    )
    assert valid.exit_code == 0
    assert "kural geçerli" in valid.output

    (tmp_path / "bozuk.yml").write_text("id: x\n", encoding="utf-8")
    invalid = runner.invoke(app, ["rules", "validate", str(tmp_path)])
    assert invalid.exit_code == EXIT_ERROR

    broken_list = runner.invoke(app, ["rules", "list", "-r", str(tmp_path)])
    assert broken_list.exit_code == EXIT_ERROR


def test_version() -> None:
    result = runner.invoke(app, ["version"])
    assert result.exit_code == 0
    assert __version__ in result.output


@pytest.mark.parametrize(
    ("text", "offset"),
    [
        ("UTC", timedelta(0)),
        ("z", timedelta(0)),
        ("+03:00", timedelta(hours=3)),
        ("-0530", timedelta(hours=-5, minutes=-30)),
    ],
)
def test_parse_tz_offsets(text: str, offset: timedelta) -> None:
    tz = parse_tz(text)
    assert tz.utcoffset(None) == offset


def test_parse_tz_iana_and_invalid() -> None:
    assert parse_tz("Europe/Istanbul") == ZoneInfo("Europe/Istanbul")
    assert parse_tz("utc") is UTC
    with pytest.raises(typer.BadParameter):
        parse_tz("Bilinmeyen/Yer")
