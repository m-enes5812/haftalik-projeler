from __future__ import annotations

import json
from datetime import UTC
from pathlib import Path

import pytest
from rich.console import Console

from logsentinel.models import Severity
from logsentinel.reporting import build_report, render_html
from logsentinel.reporting.console import print_rules, print_scan
from logsentinel.reporting.json_report import SCHEMA_VERSION, write_json
from logsentinel.rules import Rule, load_rules
from logsentinel.service import ScanOptions, ScanResult, expand_paths, scan
from tests.conftest import SAMPLES


@pytest.fixture(scope="module")
def builtin_rules() -> list[Rule]:
    return load_rules([])


@pytest.fixture(scope="module")
def attack_result(builtin_rules: list[Rule]) -> ScanResult:
    return scan([SAMPLES / "attack"], builtin_rules, ScanOptions(year=2026, tz=UTC))


def test_every_builtin_rule_fires_on_attack_samples(
    attack_result: ScanResult, builtin_rules: list[Rule]
) -> None:
    fired = {f.rule_id for f in attack_result.findings}
    assert fired == {r.id for r in builtin_rules}
    assert len(attack_result.files) == 4
    assert attack_result.warnings == []
    assert attack_result.max_severity() is Severity.CRITICAL


def test_benign_samples_produce_no_findings(builtin_rules: list[Rule]) -> None:
    result = scan([SAMPLES / "benign"], builtin_rules, ScanOptions(year=2026))
    assert result.findings == []
    assert result.events_total > 100
    assert result.max_severity() is None


def test_brute_force_finding_details(attack_result: ScanResult) -> None:
    brute = [f for f in attack_result.findings if f.rule_id == "ssh-brute-force"]
    assert brute
    assert brute[0].group["src_ip"] == "203.0.113.45"
    assert brute[0].event_count >= 10


def test_min_severity_filters_findings(builtin_rules: list[Rule]) -> None:
    options = ScanOptions(year=2026, min_severity=Severity.HIGH)
    result = scan([SAMPLES / "attack"], builtin_rules, options)
    assert result.findings
    assert all(f.severity >= Severity.HIGH for f in result.findings)


def test_unknown_files_become_warnings(tmp_path: Path, builtin_rules: list[Rule]) -> None:
    (tmp_path / "notlar.txt").write_text("bu bir log değil\n", encoding="utf-8")
    (tmp_path / "resim.png").write_bytes(b"\x89PNG")
    result = scan([tmp_path], builtin_rules, ScanOptions())
    assert len(result.warnings) == 1
    assert "notlar.txt" in result.warnings[0]
    assert result.files == []


def test_expand_paths(tmp_path: Path) -> None:
    (tmp_path / "a.log").write_text("", encoding="utf-8")
    (tmp_path / "alt").mkdir()
    (tmp_path / "alt" / "b.jsonl").write_text("", encoding="utf-8")
    (tmp_path / "c.md").write_text("", encoding="utf-8")
    assert [p.name for p in expand_paths([tmp_path])] == ["a.log", "b.jsonl"]
    assert expand_paths([tmp_path / "c.md"]) == [tmp_path / "c.md"]
    with pytest.raises(FileNotFoundError):
        expand_paths([tmp_path / "yok.log"])


def test_counts(attack_result: ScanResult) -> None:
    severity = attack_result.severity_counts()
    assert list(severity) == ["critical", "high", "medium", "low", "info"]
    assert sum(severity.values()) == len(attack_result.findings)
    tactics = attack_result.tactic_counts()
    assert "Credential Access" in tactics
    assert all(v > 0 for v in tactics.values())


def test_json_report_schema(attack_result: ScanResult, tmp_path: Path) -> None:
    path = tmp_path / "rapor" / "sonuc.json"
    write_json(attack_result, path)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["schema_version"] == SCHEMA_VERSION
    assert data["tool"]["name"] == "logsentinel"
    assert data["summary"]["findings"] == len(attack_result.findings)
    assert data["summary"]["events"] == attack_result.events_total
    assert {f["parser"] for f in data["files"]} == {"syslog", "nginx", "windows"}
    finding = data["findings"][0]
    assert set(finding) >= {"rule_id", "severity", "first_seen", "mitre", "samples", "group"}
    assert finding["mitre"][0]["url"].startswith("https://attack.mitre.org/")
    assert finding["samples"][0]["line"] >= 1
    assert data == build_report(attack_result) | {"generated_at": data["generated_at"]}


def test_html_report_escapes_log_content(attack_result: ScanResult) -> None:
    html = render_html(attack_result)
    assert html.startswith("<!doctype html>") or html.lower().startswith("<!doctype html>")
    assert "ssh-brute-force" in html
    assert "attack.mitre.org" in html
    # Örnek saldırı verisinde XSS denemesi var: ham etiket rapora sızmamalı.
    assert "<script>alert" not in html
    assert "&lt;script&gt;" in html


def test_console_output(attack_result: ScanResult, builtin_rules: list[Rule]) -> None:
    console = Console(record=True, width=200)
    print_scan(attack_result, console)
    text = console.export_text()
    assert "ssh-brute-force" in text
    assert "203.0.113.45" in text

    console = Console(record=True, width=200)
    print_rules(builtin_rules, console)
    assert "T1110" in console.export_text()


def test_console_output_without_findings(builtin_rules: list[Rule]) -> None:
    result = scan([SAMPLES / "benign"], builtin_rules, ScanOptions(year=2026))
    console = Console(record=True, width=200)
    print_scan(result, console)
    assert "bulgu" in console.export_text().lower()
