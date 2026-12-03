from __future__ import annotations

from logsentinel.engine import DetectionEngine
from logsentinel.models import Finding
from tests.conftest import T0, EventFactory, rule_from_yaml

BRUTE = """
id: brute
title: Kaba kuvvet
severity: high
logsource: auth
mitre: [T1110]
detection:
  sel: {action: failed_login}
  condition: sel
aggregation: {group_by: [src_ip], window: 60s, threshold: 3}
"""

SPRAY = """
id: spray
title: Parola püskürtme
severity: medium
logsource: auth
mitre: [T1110.003]
detection:
  sel: {action: failed_login}
  condition: sel
aggregation: {group_by: [src_ip], window: 10m, threshold: 3, distinct: user}
"""

SINGLE = """
id: root-login
title: Root girişi
severity: critical
logsource: auth
mitre: [T1078]
detection:
  sel: {action: accepted_login, user: root}
  condition: sel
"""


def run(rule_text: str, events: list) -> list[Finding]:  # type: ignore[type-arg]
    return DetectionEngine([rule_from_yaml(rule_text)]).run(events)


def failed(make_event: EventFactory, t: float, ip: str = "203.0.113.1", user: str = "root"):  # type: ignore[no-untyped-def]
    return make_event(t, action="failed_login", src_ip=ip, user=user)


def test_below_threshold_produces_nothing(make_event: EventFactory) -> None:
    assert run(BRUTE, [failed(make_event, 0), failed(make_event, 10)]) == []


def test_threshold_reached_within_window(make_event: EventFactory) -> None:
    events = [failed(make_event, t) for t in (0, 20, 40, 50)]
    [finding] = run(BRUTE, events)
    assert finding.event_count == 4  # eşikten sonraki olay da aynı bulguya eklenir
    assert finding.group == {"src_ip": "203.0.113.1"}
    assert finding.first_seen == T0
    assert (finding.last_seen - finding.first_seen).total_seconds() == 50


def test_events_spread_beyond_window_do_not_trigger(make_event: EventFactory) -> None:
    events = [failed(make_event, t) for t in (0, 50, 100, 150)]
    assert run(BRUTE, events) == []


def test_groups_are_counted_separately(make_event: EventFactory) -> None:
    events = [failed(make_event, t, ip="203.0.113.1") for t in (0, 1)]
    events += [failed(make_event, t, ip="198.51.100.2") for t in (2, 3, 4)]
    [finding] = run(BRUTE, events)
    assert finding.group == {"src_ip": "198.51.100.2"}


def test_quiet_period_closes_finding_and_new_wave_opens_another(make_event: EventFactory) -> None:
    first_wave = [failed(make_event, t) for t in (0, 5, 10, 15)]
    second_wave = [failed(make_event, t) for t in (300, 305, 310)]
    findings = run(BRUTE, first_wave + second_wave)
    assert [f.event_count for f in findings] == [4, 3]


def test_unsorted_input_is_ordered_by_time(make_event: EventFactory) -> None:
    events = [failed(make_event, t) for t in (40, 0, 20)]
    [finding] = run(BRUTE, events)
    assert finding.first_seen == T0


def test_distinct_counts_unique_values(make_event: EventFactory) -> None:
    same_user = [failed(make_event, t, user="root") for t in range(10)]
    assert run(SPRAY, same_user) == []

    users = [failed(make_event, t, user=u) for t, u in enumerate(["a", "b", "a", "c", "d"])]
    [finding] = run(SPRAY, users)
    assert finding.distinct_values == {"a", "b", "c", "d"}
    assert finding.event_count == 5


def test_distinct_ignores_events_without_the_field(make_event: EventFactory) -> None:
    events = [make_event(t, action="failed_login", src_ip="203.0.113.1") for t in range(5)]
    assert run(SPRAY, events) == []


def test_rule_without_aggregation_yields_one_finding_per_event(make_event: EventFactory) -> None:
    events = [
        make_event(0, action="accepted_login", user="root"),
        make_event(1, action="accepted_login", user="enes"),
        make_event(2, action="accepted_login", user="ROOT"),
    ]
    findings = run(SINGLE, events)
    assert len(findings) == 2
    assert all(f.event_count == 1 and f.group == {} for f in findings)


def test_samples_are_capped(make_event: EventFactory) -> None:
    events = [failed(make_event, t) for t in range(20)]
    [finding] = run(BRUTE, events)
    assert finding.event_count == 20
    assert len(finding.samples) == Finding.MAX_SAMPLES


def test_findings_sorted_by_severity_then_time(make_event: EventFactory) -> None:
    engine = DetectionEngine([rule_from_yaml(BRUTE), rule_from_yaml(SINGLE)])
    events = [failed(make_event, t) for t in (0, 1, 2)]
    events.append(make_event(100, action="accepted_login", user="root"))
    findings = engine.run(events)
    assert [f.rule_id for f in findings] == ["root-login", "brute"]
