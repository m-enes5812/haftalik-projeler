"""Komut satırı arayüzü.

Çıkış kodları:
    0  tarama tamamlandı, ``--fail-on`` eşiğine ulaşan bulgu yok
    1  ``--fail-on`` eşiğinde veya üstünde bulgu var (cron/CI'da alarm için)
    2  kullanım ya da yapılandırma hatası (bozuk kural, olmayan dosya, ...)
"""

from __future__ import annotations

import re
from datetime import UTC, timedelta, timezone, tzinfo
from pathlib import Path
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import typer
from rich.console import Console
from rich.markup import escape

from logsentinel import __version__
from logsentinel.models import Severity
from logsentinel.parsers import PARSERS
from logsentinel.reporting import write_html, write_json
from logsentinel.reporting.console import print_rules, print_scan
from logsentinel.rules import RuleLoadError, load_rules
from logsentinel.service import ScanOptions, scan

EXIT_FINDINGS = 1
EXIT_ERROR = 2

app = typer.Typer(
    name="logsentinel",
    help="Güvenlik loglarında kural tabanlı saldırı tespiti (SSH/auth, Nginx, UFW, Windows).",
    no_args_is_help=True,
    add_completion=False,
)
rules_app = typer.Typer(help="Kuralları listele ve doğrula.", no_args_is_help=True)
app.add_typer(rules_app, name="rules")

console = Console()
err_console = Console(stderr=True)

_OFFSET = re.compile(r"^(?P<sign>[+-])(?P<h>\d{2}):?(?P<m>\d{2})$")


def parse_tz(text: str) -> tzinfo:
    """``UTC``, ``+03:00`` ya da IANA adı (``Europe/Istanbul``) kabul eder."""
    if text.upper() in ("UTC", "Z"):
        return UTC
    if m := _OFFSET.match(text):
        delta = timedelta(hours=int(m["h"]), minutes=int(m["m"]))
        return timezone(-delta if m["sign"] == "-" else delta)
    try:
        return ZoneInfo(text)
    except (ZoneInfoNotFoundError, ValueError):
        raise typer.BadParameter(f"geçersiz saat dilimi: {text}") from None


def _severity(value: str) -> Severity:
    try:
        return Severity.parse(value)
    except ValueError as exc:
        raise typer.BadParameter(str(exc)) from None


def _fail(message: str) -> typer.Exit:
    err_console.print(f"[bold red]hata:[/] {escape(message)}")
    return typer.Exit(EXIT_ERROR)


@app.command("scan")
def scan_command(
    paths: Annotated[list[Path], typer.Argument(help="Log dosyaları veya dizinleri.")],
    fmt: Annotated[
        str,
        typer.Option("--format", "-f", help=f"auto veya {', '.join(PARSERS)}."),
    ] = "auto",
    rules_dirs: Annotated[
        list[Path] | None,
        typer.Option("--rules", "-r", help="Ek kural dizini/dosyası (tekrarlanabilir)."),
    ] = None,
    no_builtin: Annotated[
        bool, typer.Option("--no-builtin", help="Yerleşik kuralları yükleme.")
    ] = False,
    json_out: Annotated[Path | None, typer.Option("--json", help="JSON rapor yolu.")] = None,
    html_out: Annotated[Path | None, typer.Option("--html", help="HTML rapor yolu.")] = None,
    min_severity: Annotated[
        str, typer.Option("--min-severity", help="Bu seviyenin altındaki bulguları gizle.")
    ] = "info",
    fail_on: Annotated[
        str | None,
        typer.Option("--fail-on", help="Bu seviyede/üstünde bulgu varsa 1 ile çık."),
    ] = None,
    year: Annotated[
        int | None, typer.Option(help="Yılsız syslog zaman damgaları için yıl.")
    ] = None,
    tz: Annotated[
        str, typer.Option("--tz", help="Saat dilimsiz loglar için dilim (UTC, +03:00...).")
    ] = "UTC",
    quiet: Annotated[bool, typer.Option("--quiet", "-q", help="Tablo yazdırma.")] = False,
) -> None:
    """Logları tarar, bulguları gösterir ve isteğe bağlı JSON/HTML rapor yazar."""
    if fmt != "auto" and fmt not in PARSERS:
        raise typer.BadParameter(f"bilinmeyen biçim: {fmt}", param_hint="--format")
    options = ScanOptions(fmt=fmt, tz=parse_tz(tz), min_severity=_severity(min_severity))
    if year is not None:
        options.year = year
    fail_threshold = _severity(fail_on) if fail_on else None

    try:
        rules = load_rules(rules_dirs or [], include_builtin=not no_builtin)
    except RuleLoadError as exc:
        for line in exc.errors:
            err_console.print(f"[red]kural hatası:[/] {escape(line)}")
        raise typer.Exit(EXIT_ERROR) from None
    if not rules:
        raise _fail("yüklenecek kural yok")

    try:
        result = scan(paths, rules, options)
    except FileNotFoundError as exc:
        raise _fail(str(exc)) from None

    if not quiet:
        print_scan(result, console)
    if json_out:
        write_json(result, json_out)
        console.print(f"JSON rapor: {escape(str(json_out))}")
    if html_out:
        write_html(result, html_out)
        console.print(f"HTML rapor: {escape(str(html_out))}")

    worst = result.max_severity()
    if fail_threshold is not None and worst is not None and worst >= fail_threshold:
        raise typer.Exit(EXIT_FINDINGS)


@rules_app.command("list")
def rules_list(
    rules_dirs: Annotated[
        list[Path] | None, typer.Option("--rules", "-r", help="Ek kural dizini.")
    ] = None,
    no_builtin: Annotated[bool, typer.Option("--no-builtin")] = False,
) -> None:
    """Yüklenen kuralları ATT&CK eşlemeleriyle listeler."""
    try:
        rules = load_rules(rules_dirs or [], include_builtin=not no_builtin)
    except RuleLoadError as exc:
        raise _fail(str(exc)) from None
    print_rules(rules, console)


@rules_app.command("validate")
def rules_validate(
    paths: Annotated[list[Path], typer.Argument(help="Doğrulanacak kural dizinleri/dosyaları.")],
) -> None:
    """Kural dosyalarını şemaya, koşul sözdizimine ve ATT&CK kataloğuna göre doğrular."""
    try:
        rules = load_rules(paths, include_builtin=False)
    except RuleLoadError as exc:
        for line in exc.errors:
            err_console.print(f"[red]x[/] {escape(line)}")
        raise typer.Exit(EXIT_ERROR) from None
    console.print(f"[green]{len(rules)} kural geçerli.[/]")


@app.command("version")
def version() -> None:
    """Sürümü yazdırır."""
    console.print(f"logsentinel {__version__}")


if __name__ == "__main__":  # pragma: no cover
    app()
