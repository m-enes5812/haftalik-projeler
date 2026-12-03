from __future__ import annotations

from datetime import timedelta
from pathlib import Path

import pytest

from logsentinel import mitre
from logsentinel.models import Severity
from logsentinel.rules import RuleLoadError, load_rules, parse_rules_text
from logsentinel.rules.loader import builtin_rules_dir
from logsentinel.rules.model import LOG_SOURCES, parse_duration
from tests.conftest import EventFactory, rule_from_yaml

VALID = """
id: test-rule
title: Test kuralı
severity: high
logsource: auth
mitre: [t1110]
detection:
  sel:
    action: failed_login
  filter:
    src_ip|cidr: 10.0.0.0/8
  condition: sel and not filter
aggregation:
  group_by: [src_ip]
  window: 5m
  threshold: 3
"""


def test_valid_rule_is_compiled(make_event: EventFactory) -> None:
    rule = rule_from_yaml(VALID)
    assert rule.severity is Severity.HIGH
    assert rule.mitre == ["T1110"]  # büyük harfe normalize edilir
    assert rule.tactics == ["Credential Access"]
    assert rule.aggregation is not None
    assert rule.aggregation.window == timedelta(minutes=5)
    assert rule.matches(make_event(action="failed_login", src_ip="203.0.113.1"))
    assert not rule.matches(make_event(action="failed_login", src_ip="10.0.0.1"))
    # logsource farklıysa seçim eşleşse bile kural uygulanmaz
    assert not rule.matches(make_event(source="nginx", action="failed_login"))


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("30s", timedelta(seconds=30)),
        ("5m", timedelta(minutes=5)),
        (" 2h", timedelta(hours=2)),
        ("1d", timedelta(days=1)),
    ],
)
def test_parse_duration(text: str, expected: timedelta) -> None:
    assert parse_duration(text) == expected


@pytest.mark.parametrize("text", ["0s", "5", "5w", "-1m", "beş dakika"])
def test_parse_duration_rejects(text: str) -> None:
    with pytest.raises(ValueError, match="geçersiz süre"):
        parse_duration(text)


@pytest.mark.parametrize(
    ("old", "new", "message"),
    [
        ("id: test-rule", "id: Test Kuralı", "id"),
        ("severity: high", "severity: korkunç", "severity"),
        ("logsource: auth", "logsource: apache", "bilinmeyen logsource"),
        ("mitre: [t1110]", "mitre: [T9999]", "katalogda olmayan"),
        ("mitre: [t1110]", "mitre: []", "mitre"),
        ("  condition: sel and not filter", "  condition: sel or", "beklenmedik"),
        ("  condition: sel and not filter", "", "condition zorunlu"),
        ("    action: failed_login", "    action|benzer: x", "bilinmeyen değiştirici"),
        ("  threshold: 3", "  threshold: 0", "threshold"),
        ("  window: 5m", "  window: yarım saat", "geçersiz süre"),
        ("title: Test kuralı", "title: Test kuralı\nbilinmeyen_alan: 1", "bilinmeyen_alan"),
    ],
)
def test_invalid_rules_report_readable_errors(old: str, new: str, message: str) -> None:
    assert old in VALID
    rules, errors = parse_rules_text(VALID.replace(old, new), "kural.yml")
    assert rules == []
    assert errors
    assert any(message in e for e in errors), errors
    assert all(e.startswith("kural.yml#1") for e in errors)


def test_detection_without_selections_is_rejected() -> None:
    text = VALID.split("detection:")[0] + "detection:\n  condition: sel\n"
    _, errors = parse_rules_text(text, "x")
    assert any("en az bir seçim" in e for e in errors)


def test_multi_document_yaml_and_non_mapping_documents() -> None:
    text = VALID + "---\n- bir liste\n---\n" + VALID.replace("test-rule", "test-rule-2")
    rules, errors = parse_rules_text(text, "çoklu.yml")
    assert [r.id for r in rules] == ["test-rule", "test-rule-2"]
    assert errors == ["çoklu.yml#2: kural bir eşleme (mapping) olmalı"]


def test_yaml_syntax_error() -> None:
    rules, errors = parse_rules_text("id: [kapanmamış", "bozuk.yml")
    assert rules == []
    assert errors[0].startswith("bozuk.yml: YAML hatası")


def test_load_rules_from_directory_with_builtin(tmp_path: Path) -> None:
    (tmp_path / "alt").mkdir()
    (tmp_path / "alt" / "ozel.yaml").write_text(VALID, encoding="utf-8")
    (tmp_path / "notlar.txt").write_text("kural değil", encoding="utf-8")
    rules = load_rules([tmp_path])
    ids = [r.id for r in rules]
    assert "test-rule" in ids
    assert "ssh-brute-force" in ids
    assert ids == sorted(ids)


def test_load_rules_single_file_without_builtin(tmp_path: Path) -> None:
    path = tmp_path / "tek.yml"
    path.write_text(VALID, encoding="utf-8")
    assert [r.id for r in load_rules([path], include_builtin=False)] == ["test-rule"]


def test_load_rules_reports_duplicates_and_missing_dirs(tmp_path: Path) -> None:
    (tmp_path / "a.yml").write_text(VALID, encoding="utf-8")
    (tmp_path / "b.yml").write_text(VALID, encoding="utf-8")
    with pytest.raises(RuleLoadError) as info:
        load_rules([tmp_path, tmp_path / "yok"], include_builtin=False)
    errors = info.value.errors
    assert any("birden fazla kez tanımlı: test-rule" in e for e in errors)
    assert any("kural dizini bulunamadı" in e for e in errors)


def test_builtin_rules_are_valid_and_well_formed() -> None:
    rules = load_rules([builtin_rules_dir()], include_builtin=False)
    assert len(rules) >= 20
    assert {r.logsource for r in rules} == set(LOG_SOURCES)
    for rule in rules:
        assert rule.description, rule.id
        assert rule.falsepositives, f"{rule.id}: falsepositives boş"
        assert rule.tactics, rule.id


def test_mitre_catalog_consistency() -> None:
    for tid, technique in mitre.CATALOG.items():
        assert technique.id == tid
        assert technique.tactics
        assert set(technique.tactics) <= set(mitre.TACTIC_ORDER)
        assert technique.url.startswith("https://attack.mitre.org/techniques/")
    assert mitre.CATALOG["T1110.001"].url.endswith("/T1110/001/")
    assert mitre.lookup("t1110").id == "T1110"
    with pytest.raises(KeyError):
        mitre.lookup("T0000")
    # Taktikler ATT&CK sırasında ve tekrarsız döner.
    assert mitre.tactics_for(["T1078", "T1110"]) == [
        "Initial Access",
        "Persistence",
        "Defense Evasion",
        "Credential Access",
    ]
