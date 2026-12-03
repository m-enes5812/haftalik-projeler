"""Makine tarafından okunabilir JSON rapor (SIEM'e aktarma, CI çıktısı vb.)."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from logsentinel import __version__, mitre
from logsentinel.models import Finding
from logsentinel.service import ScanResult

SCHEMA_VERSION = 1


def _iso(ts: datetime) -> str:
    return ts.isoformat()


def finding_to_dict(finding: Finding) -> dict[str, Any]:
    techniques = [mitre.lookup(t) for t in finding.mitre]
    return {
        "rule_id": finding.rule_id,
        "title": finding.title,
        "description": finding.description,
        "severity": finding.severity.label,
        "group": finding.group,
        "first_seen": _iso(finding.first_seen),
        "last_seen": _iso(finding.last_seen),
        "duration_seconds": int((finding.last_seen - finding.first_seen).total_seconds()),
        "event_count": finding.event_count,
        "distinct_values": sorted(finding.distinct_values),
        "mitre": [
            {"id": t.id, "name": t.name, "tactics": list(t.tactics), "url": t.url}
            for t in techniques
        ],
        "samples": [
            {"file": e.file, "line": e.line_no, "timestamp": _iso(e.timestamp), "raw": e.raw}
            for e in finding.samples
        ],
    }


def build_report(result: ScanResult) -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "tool": {"name": "logsentinel", "version": __version__},
        "generated_at": _iso(result.generated_at),
        "summary": {
            "files": len(result.files),
            "events": result.events_total,
            "skipped_lines": result.skipped_total,
            "rules": len(result.rules),
            "findings": len(result.findings),
            "by_severity": result.severity_counts(),
            "by_tactic": result.tactic_counts(),
        },
        "files": [
            {
                "path": s.file,
                "parser": s.parser,
                "lines": s.lines_total,
                "events": s.events,
                "skipped": s.skipped,
            }
            for s in result.files
        ],
        "warnings": list(result.warnings),
        "findings": [finding_to_dict(f) for f in result.findings],
    }


def write_json(result: ScanResult, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(build_report(result), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
