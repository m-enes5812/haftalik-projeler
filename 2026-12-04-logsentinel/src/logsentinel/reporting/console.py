"""Terminal çıktısı (rich tabloları)."""

from __future__ import annotations

from datetime import UTC

from rich.console import Console
from rich.markup import escape
from rich.table import Table

from logsentinel.models import Severity
from logsentinel.rules import Rule
from logsentinel.service import ScanResult

SEVERITY_STYLE = {
    Severity.CRITICAL: "bold white on red",
    Severity.HIGH: "bold red",
    Severity.MEDIUM: "yellow",
    Severity.LOW: "cyan",
    Severity.INFO: "dim",
}


def _group_text(group: dict[str, object]) -> str:
    # Grup değerleri saldırgan kontrolündeki log verisidir; rich biçimlendirmesine kaçmasın.
    return escape(", ".join(f"{k}={v}" for k, v in group.items())) or "-"


def print_scan(result: ScanResult, console: Console) -> None:
    files = Table(title="Ayrıştırılan dosyalar", title_justify="left")
    files.add_column("Dosya")
    files.add_column("Biçim")
    files.add_column("Olay", justify="right")
    files.add_column("Atlanan", justify="right")
    for s in result.files:
        files.add_row(escape(s.file), s.parser, str(s.events), str(s.skipped))
    console.print(files)
    for warning in result.warnings:
        console.print(f"[yellow]uyarı:[/] {escape(warning)}")

    if not result.findings:
        console.print("[green]Bulgu yok.[/]")
        return

    table = Table(title=f"Bulgular ({len(result.findings)})", title_justify="left")
    table.add_column("Önem")
    table.add_column("Kural")
    table.add_column("Grup")
    table.add_column("Olay", justify="right")
    table.add_column("İlk görülme (UTC)")
    table.add_column("ATT&CK")
    for f in result.findings:
        table.add_row(
            f"[{SEVERITY_STYLE[f.severity]}]{f.severity.label}[/]",
            f"{escape(f.title)}\n[dim]{f.rule_id}[/]",
            _group_text(dict(f.group)),
            str(f.event_count),
            f.first_seen.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S"),
            ", ".join(f.mitre),
        )
    console.print(table)

    summary = ", ".join(f"{k}: {v}" for k, v in result.severity_counts().items() if v)
    console.print(f"Özet: {summary}")


def print_rules(rules: list[Rule], console: Console) -> None:
    table = Table(title=f"Kurallar ({len(rules)})", title_justify="left")
    table.add_column("Kimlik")
    table.add_column("Kaynak")
    table.add_column("Önem")
    table.add_column("Toplama")
    table.add_column("ATT&CK")
    for rule in rules:
        agg = rule.aggregation
        agg_text = "-"
        if agg is not None:
            what = f"farklı {agg.distinct}" if agg.distinct else "olay"
            window = int(agg.window.total_seconds())
            agg_text = f">= {agg.threshold} {what} / {window}s"
            if agg.group_by:
                agg_text += f" ({', '.join(agg.group_by)})"
        table.add_row(
            rule.id,
            rule.logsource,
            f"[{SEVERITY_STYLE[rule.severity]}]{rule.severity.label}[/]",
            agg_text,
            ", ".join(rule.mitre),
        )
    console.print(table)
