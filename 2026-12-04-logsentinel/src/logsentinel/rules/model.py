"""Kural şeması (pydantic) ve derlenmiş kural nesnesi."""

from __future__ import annotations

import re
from datetime import timedelta
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, field_validator, model_validator

from logsentinel import mitre
from logsentinel.models import LogEvent, Severity
from logsentinel.rules.condition import Predicate, compile_condition
from logsentinel.rules.matchers import compile_selection

LOG_SOURCES = ("auth", "firewall", "nginx", "windows")
_DURATION = re.compile(r"^(?P<amount>\d+)\s*(?P<unit>[smhd])$")
_UNITS = {"s": "seconds", "m": "minutes", "h": "hours", "d": "days"}


def parse_duration(text: str) -> timedelta:
    """``30s``, ``5m``, ``1h``, ``2d`` biçimindeki süreyi çözer."""
    m = _DURATION.match(text.strip())
    if not m or int(m["amount"]) == 0:
        raise ValueError(f"geçersiz süre '{text}' (ör. 30s, 5m, 1h)")
    return timedelta(**{_UNITS[m["unit"]]: int(m["amount"])})


class Aggregation(BaseModel):
    """Eşik tabanlı toplama: ``window`` içinde ``threshold`` olay (veya farklı değer)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    group_by: list[str] = Field(default_factory=list)
    window: timedelta
    threshold: int = Field(ge=1)
    distinct: str | None = None

    @field_validator("window", mode="before")
    @classmethod
    def _parse_window(cls, value: Any) -> timedelta:
        if isinstance(value, timedelta):
            return value
        return parse_duration(str(value))


class Rule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[a-z0-9][a-z0-9\-]*$")
    title: str = Field(min_length=3)
    description: str = ""
    severity: Severity
    logsource: str
    mitre: list[str] = Field(min_length=1)
    detection: dict[str, Any]
    aggregation: Aggregation | None = None
    falsepositives: list[str] = Field(default_factory=list)
    references: list[str] = Field(default_factory=list)

    _predicate: Predicate = PrivateAttr()

    @field_validator("severity", mode="before")
    @classmethod
    def _parse_severity(cls, value: Any) -> Severity:
        if isinstance(value, Severity):
            return value
        return Severity.parse(str(value))

    @field_validator("logsource")
    @classmethod
    def _check_logsource(cls, value: str) -> str:
        if value not in LOG_SOURCES:
            raise ValueError(f"bilinmeyen logsource '{value}' (geçerli: {', '.join(LOG_SOURCES)})")
        return value

    @field_validator("mitre")
    @classmethod
    def _check_mitre(cls, value: list[str]) -> list[str]:
        normalized = [v.strip().upper() for v in value]
        unknown = [v for v in normalized if v not in mitre.CATALOG]
        if unknown:
            raise ValueError(f"katalogda olmayan ATT&CK teknikleri: {', '.join(unknown)}")
        return normalized

    @model_validator(mode="after")
    def _compile(self) -> Rule:
        detection = dict(self.detection)
        condition = detection.pop("condition", None)
        if not isinstance(condition, str):
            raise ValueError("detection.condition zorunlu ve metin olmalı")
        if not detection:
            raise ValueError("detection en az bir seçim bloğu içermeli")
        selections = {name: compile_selection(name, spec) for name, spec in detection.items()}
        self._predicate = compile_condition(condition, selections)
        return self

    def matches(self, event: LogEvent) -> bool:
        return event.source == self.logsource and self._predicate(event)

    @property
    def tactics(self) -> list[str]:
        return mitre.tactics_for(self.mitre)
