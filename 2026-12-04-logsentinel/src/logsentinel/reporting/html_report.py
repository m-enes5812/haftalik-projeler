"""Tek dosyalık, dış bağımlılıksız HTML rapor.

Log satırları saldırganın kontrolündeki veriyi (User-Agent, URL yolu, kullanıcı adı)
içerir. Bu yüzden Jinja2 ``autoescape`` her zaman açık; rapor açıldığında log içindeki
``<script>`` çalışmaz (bkz. ``tests/test_reporting.py``).
"""

from __future__ import annotations

from pathlib import Path

from jinja2 import Environment, PackageLoader, select_autoescape

from logsentinel.reporting.json_report import build_report
from logsentinel.service import ScanResult

_env = Environment(
    loader=PackageLoader("logsentinel", "templates"),
    autoescape=select_autoescape(enabled_extensions=("html", "j2"), default=True),
    trim_blocks=True,
    lstrip_blocks=True,
)


def render_html(result: ScanResult) -> str:
    template = _env.get_template("report.html.j2")
    return template.render(report=build_report(result))


def write_html(result: ScanResult, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(render_html(result), encoding="utf-8")
