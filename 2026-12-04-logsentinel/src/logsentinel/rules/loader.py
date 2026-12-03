"""YAML kural dosyalarını yükler ve doğrular.

Bir dosyada ``---`` ile ayrılmış birden çok kural olabilir. Hatalar ilk hatada durmadan
toplanır; kullanıcı tüm sorunları tek seferde görür (``logsentinel rules validate``).
"""

from __future__ import annotations

from collections.abc import Iterable
from importlib import resources
from pathlib import Path
from typing import Any

import yaml
from pydantic import ValidationError

from logsentinel.rules.model import Rule

_RULE_SUFFIXES = (".yml", ".yaml")


class RuleLoadError(Exception):
    """Bir veya daha çok kural yüklenemedi."""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("\n".join(errors))
        self.errors = errors


def builtin_rules_dir() -> Path:
    return Path(str(resources.files("logsentinel") / "builtin_rules"))


def rule_files(directory: Path) -> list[Path]:
    if directory.is_file():
        return [directory]
    if not directory.is_dir():
        raise RuleLoadError([f"{directory}: kural dizini bulunamadı"])
    return sorted(p for p in directory.rglob("*") if p.suffix in _RULE_SUFFIXES)


def parse_rules_text(text: str, origin: str) -> tuple[list[Rule], list[str]]:
    """YAML metnindeki kuralları ayrıştırır; (kurallar, hata mesajları) döner."""
    rules: list[Rule] = []
    errors: list[str] = []
    try:
        documents = [d for d in yaml.safe_load_all(text) if d is not None]
    except yaml.YAMLError as exc:
        return [], [f"{origin}: YAML hatası: {exc}"]
    for index, doc in enumerate(documents, start=1):
        label = _label(origin, index, doc)
        if not isinstance(doc, dict):
            errors.append(f"{label}: kural bir eşleme (mapping) olmalı")
            continue
        try:
            rules.append(Rule.model_validate(doc))
        except ValidationError as exc:
            errors.extend(f"{label}: {_format_error(err)}" for err in exc.errors())
    return rules, errors


def load_rules(directories: Iterable[Path], include_builtin: bool = True) -> list[Rule]:
    dirs = ([builtin_rules_dir()] if include_builtin else []) + list(directories)
    rules: list[Rule] = []
    errors: list[str] = []
    for directory in dirs:
        try:
            files = rule_files(directory)
        except RuleLoadError as exc:
            errors.extend(exc.errors)
            continue
        for path in files:
            parsed, file_errors = parse_rules_text(path.read_text(encoding="utf-8"), str(path))
            rules.extend(parsed)
            errors.extend(file_errors)

    seen: dict[str, int] = {}
    for rule in rules:
        seen[rule.id] = seen.get(rule.id, 0) + 1
    errors.extend(
        f"kural kimliği birden fazla kez tanımlı: {rid}" for rid, n in seen.items() if n > 1
    )

    if errors:
        raise RuleLoadError(errors)
    return sorted(rules, key=lambda r: r.id)


def _label(origin: str, index: int, doc: Any) -> str:
    rule_id = doc.get("id") if isinstance(doc, dict) else None
    return f"{origin}#{index}" + (f" ({rule_id})" if rule_id else "")


def _format_error(err: Any) -> str:
    location = ".".join(str(part) for part in err.get("loc", ())) or "kural"
    message = str(err.get("msg", "geçersiz değer")).removeprefix("Value error, ")
    return f"{location}: {message}"
