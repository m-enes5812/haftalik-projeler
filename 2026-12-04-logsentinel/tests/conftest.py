from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from logsentinel.models import FieldValue, LogEvent
from logsentinel.parsers import ParseContext
from logsentinel.rules import Rule, parse_rules_text

SAMPLES = Path(__file__).resolve().parent.parent / "samples"
T0 = datetime(2026, 12, 3, 8, 0, 0, tzinfo=UTC)


@pytest.fixture
def ctx() -> ParseContext:
    return ParseContext(file="test.log", year=2026)


EventFactory = Callable[..., LogEvent]


@pytest.fixture
def make_event() -> EventFactory:
    def factory(
        seconds: float = 0,
        source: str = "auth",
        **fields: FieldValue,
    ) -> LogEvent:
        return LogEvent(
            timestamp=T0 + timedelta(seconds=seconds),
            source=source,
            fields=dict(fields),
            raw=f"raw {fields}",
            file="test.log",
            line_no=1,
        )

    return factory


def rule_from_yaml(text: str) -> Rule:
    rules, errors = parse_rules_text(text, "<test>")
    assert not errors, errors
    assert len(rules) == 1
    return rules[0]
