"""Tespit motoru: olayları kurallarla eşleştirir, eşik kurallarını kayan pencereyle toplar.

Toplama mantığı (grup başına):

1. Eşleşen olay penceredeki kuyruğa eklenir; ``window``'dan eski olaylar kuyruktan düşer.
2. Kuyruktaki olay sayısı (ya da ``distinct`` alanının farklı değer sayısı) eşiğe
   ulaştığında bir bulgu açılır ve kuyruk boşaltılır.
3. Açık bulgudan sonra gelen olaylar, son olaydan bu yana ``window`` kadar sessizlik
   olmadıkça aynı bulguya eklenir. Böylece 500 denemelik bir saldırı 60 ayrı bulgu
   değil, 500 olay sayılı tek bir bulgu olarak raporlanır.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass, field

from logsentinel.models import FieldValue, Finding, LogEvent
from logsentinel.rules.model import Aggregation, Rule

GroupKey = tuple[str | None, ...]


@dataclass(slots=True)
class _GroupState:
    window: deque[LogEvent] = field(default_factory=deque)
    active: Finding | None = None


class DetectionEngine:
    def __init__(self, rules: Iterable[Rule]) -> None:
        self.rules = list(rules)

    def run(self, events: Iterable[LogEvent]) -> list[Finding]:
        ordered = sorted(events, key=lambda e: e.timestamp)
        findings: list[Finding] = []
        for rule in self.rules:
            matched = [e for e in ordered if rule.matches(e)]
            if not matched:
                continue
            if rule.aggregation is None:
                findings.extend(_single_finding(rule, e) for e in matched)
            else:
                findings.extend(_aggregate(rule, rule.aggregation, matched))
        findings.sort(key=lambda f: (-f.severity, f.first_seen, f.rule_id))
        return findings


def _new_finding(rule: Rule, group: dict[str, FieldValue | None], first: LogEvent) -> Finding:
    return Finding(
        rule_id=rule.id,
        title=rule.title,
        description=rule.description,
        severity=rule.severity,
        mitre=list(rule.mitre),
        group=group,
        first_seen=first.timestamp,
        last_seen=first.timestamp,
    )


def _single_finding(rule: Rule, event: LogEvent) -> Finding:
    finding = _new_finding(rule, {}, event)
    finding.add(event)
    return finding


def _distinct_value(agg: Aggregation, event: LogEvent) -> str | None:
    if agg.distinct is None:
        return None
    value = event.get(agg.distinct)
    return None if value is None else str(value)


def _aggregate(rule: Rule, agg: Aggregation, events: list[LogEvent]) -> list[Finding]:
    states: dict[GroupKey, _GroupState] = {}
    findings: list[Finding] = []

    for event in events:
        key: GroupKey = tuple(
            None if (v := event.get(name)) is None else str(v) for name in agg.group_by
        )
        state = states.setdefault(key, _GroupState())

        active = state.active
        if active is not None:
            if event.timestamp - active.last_seen <= agg.window:
                active.add(event, _distinct_value(agg, event))
                continue
            state.active = None  # sessizlik penceresi aşıldı; saldırı dalgası kapandı

        state.window.append(event)
        while event.timestamp - state.window[0].timestamp > agg.window:
            state.window.popleft()

        if _metric(agg, state.window) >= agg.threshold:
            group = {name: event.get(name) for name in agg.group_by}
            finding = _new_finding(rule, group, state.window[0])
            for windowed in state.window:
                finding.add(windowed, _distinct_value(agg, windowed))
            findings.append(finding)
            state.active = finding
            state.window.clear()

    return findings


def _metric(agg: Aggregation, window: deque[LogEvent]) -> int:
    if agg.distinct is None:
        return len(window)
    return len({v for e in window if (v := _distinct_value(agg, e)) is not None})
