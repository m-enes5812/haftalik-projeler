"""Motorun tüm katmanlarında paylaşılan veri modelleri."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from enum import IntEnum

FieldValue = str | int


class Severity(IntEnum):
    """Bulgu önem derecesi. Sıralanabilir olması için IntEnum."""

    INFO = 0
    LOW = 1
    MEDIUM = 2
    HIGH = 3
    CRITICAL = 4

    @classmethod
    def parse(cls, value: str) -> Severity:
        try:
            return cls[value.strip().upper()]
        except KeyError:
            allowed = ", ".join(s.label for s in cls)
            raise ValueError(f"bilinmeyen önem derecesi '{value}' (geçerli: {allowed})") from None

    @property
    def label(self) -> str:
        return self.name.lower()


@dataclass(frozen=True, slots=True)
class LogEvent:
    """Ayrıştırılmış tek bir log satırı.

    ``fields`` kaynağa göre değişen normalleştirilmiş alanları taşır (ör. ``src_ip``,
    ``user``, ``action``). Kurallar yalnızca bu alanlar ve ``source`` üzerinden eşleşir.
    """

    timestamp: datetime
    source: str
    fields: dict[str, FieldValue]
    raw: str
    file: str
    line_no: int

    def get(self, name: str) -> FieldValue | None:
        if name == "source":
            return self.source
        return self.fields.get(name)


@dataclass(slots=True)
class Finding:
    """Bir kuralın tetiklenmesiyle oluşan bulgu (bir veya daha çok olayın özeti)."""

    rule_id: str
    title: str
    description: str
    severity: Severity
    mitre: list[str]
    group: dict[str, FieldValue | None]
    first_seen: datetime
    last_seen: datetime
    event_count: int = 0
    distinct_values: set[str] = field(default_factory=set)
    samples: list[LogEvent] = field(default_factory=list)

    MAX_SAMPLES = 5

    def add(self, event: LogEvent, distinct_value: str | None = None) -> None:
        self.event_count += 1
        self.first_seen = min(self.first_seen, event.timestamp)
        self.last_seen = max(self.last_seen, event.timestamp)
        if distinct_value is not None:
            self.distinct_values.add(distinct_value)
        if len(self.samples) < self.MAX_SAMPLES:
            self.samples.append(event)


@dataclass(slots=True)
class ParseStats:
    """Bir dosyanın ayrıştırma istatistikleri (raporda gösterilir)."""

    file: str
    parser: str
    lines_total: int = 0
    events: int = 0
    skipped: int = 0
