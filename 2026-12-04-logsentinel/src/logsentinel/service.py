"""Uygulama servisi: dosyaları okur, kuralları çalıştırır, rapora hazır sonucu üretir.

CLI ve testler bu katmanı kullanır; ayrıştırma, kural yükleme ve raporlama birbirinden
bağımsız kalır.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, tzinfo
from pathlib import Path

from logsentinel import mitre
from logsentinel.engine import DetectionEngine
from logsentinel.models import Finding, LogEvent, ParseStats, Severity
from logsentinel.parsers import UnknownFormatError, read_events
from logsentinel.rules import Rule

_LOG_SUFFIXES = {".log", ".jsonl", ".json", ".gz", ".txt"}


@dataclass(slots=True)
class ScanOptions:
    fmt: str = "auto"
    year: int = field(default_factory=lambda: datetime.now(UTC).year)
    tz: tzinfo = UTC
    min_severity: Severity = Severity.INFO


@dataclass(slots=True)
class ScanResult:
    generated_at: datetime
    files: list[ParseStats]
    rules: list[Rule]
    findings: list[Finding]
    warnings: list[str] = field(default_factory=list)

    @property
    def events_total(self) -> int:
        return sum(s.events for s in self.files)

    @property
    def skipped_total(self) -> int:
        return sum(s.skipped for s in self.files)

    def severity_counts(self) -> dict[str, int]:
        counts = Counter(f.severity for f in self.findings)
        return {s.label: counts.get(s, 0) for s in sorted(Severity, reverse=True)}

    def tactic_counts(self) -> dict[str, int]:
        counts: Counter[str] = Counter()
        for finding in self.findings:
            counts.update(mitre.tactics_for(finding.mitre))
        return {t: counts[t] for t in mitre.TACTIC_ORDER if counts[t]}

    def max_severity(self) -> Severity | None:
        return max((f.severity for f in self.findings), default=None)


def expand_paths(paths: Iterable[Path]) -> list[Path]:
    """Dizinleri log dosyalarına açar (alt dizinler dahil); dosyaları olduğu gibi bırakır."""
    result: list[Path] = []
    for path in paths:
        if path.is_dir():
            result.extend(
                sorted(p for p in path.rglob("*") if p.is_file() and p.suffix in _LOG_SUFFIXES)
            )
        elif path.is_file():
            result.append(path)
        else:
            raise FileNotFoundError(f"bulunamadı: {path}")
    return result


def scan(paths: Iterable[Path], rules: list[Rule], options: ScanOptions) -> ScanResult:
    events: list[LogEvent] = []
    stats: list[ParseStats] = []
    warnings: list[str] = []
    for path in expand_paths(paths):
        try:
            file_events, file_stats = read_events(path, options.fmt, options.year, options.tz)
        except UnknownFormatError as exc:
            warnings.append(f"{path}: {exc}")
            continue
        events.extend(file_events)
        stats.append(file_stats)

    findings = DetectionEngine(rules).run(events)
    findings = [f for f in findings if f.severity >= options.min_severity]
    return ScanResult(
        generated_at=datetime.now(UTC),
        files=stats,
        rules=rules,
        findings=findings,
        warnings=warnings,
    )
