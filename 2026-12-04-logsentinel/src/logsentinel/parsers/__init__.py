"""Ayrıştırıcı kayıt defteri, biçim algılama ve dosya okuma."""

from __future__ import annotations

import gzip
from collections.abc import Iterator
from datetime import tzinfo
from itertools import islice
from pathlib import Path
from typing import TextIO

from logsentinel.models import LogEvent, ParseStats
from logsentinel.parsers.base import ParseContext, Parser
from logsentinel.parsers.nginx import NginxParser
from logsentinel.parsers.syslog import SyslogParser
from logsentinel.parsers.windows import WindowsEventParser

__all__ = [
    "PARSERS",
    "ParseContext",
    "Parser",
    "UnknownFormatError",
    "detect_parser",
    "get_parser",
    "read_events",
]

# Sıra önemli: JSON en ayırt edici olduğu için önce Windows deneniyor.
PARSERS: dict[str, Parser] = {
    p.name: p for p in (WindowsEventParser(), NginxParser(), SyslogParser())
}

_SNIFF_LINES = 50


class UnknownFormatError(ValueError):
    """Dosyanın biçimi otomatik algılanamadı."""


def get_parser(name: str) -> Parser:
    try:
        return PARSERS[name]
    except KeyError:
        raise ValueError(
            f"bilinmeyen biçim '{name}' (geçerli: auto, {', '.join(PARSERS)})"
        ) from None


def detect_parser(lines: list[str]) -> Parser:
    """İlk satırlara bakarak en çok satırı tanıyan ayrıştırıcıyı seçer."""
    candidates = [line for line in lines if line.strip()]
    best: Parser | None = None
    best_score = 0
    for parser in PARSERS.values():
        score = sum(1 for line in candidates if parser.sniff(line))
        if score > best_score:
            best, best_score = parser, score
    if best is None:
        raise UnknownFormatError("biçim algılanamadı; --format ile belirtin")
    return best


def _open(path: Path) -> TextIO:
    if path.suffix == ".gz":
        return gzip.open(path, "rt", encoding="utf-8", errors="replace")
    return path.open("r", encoding="utf-8", errors="replace")


def read_events(path: Path, fmt: str, year: int, tz: tzinfo) -> tuple[list[LogEvent], ParseStats]:
    """Bir log dosyasını ayrıştırır. ``fmt == "auto"`` ise biçimi kendisi algılar."""
    if fmt == "auto":
        with _open(path) as fh:
            head = list(islice(fh, _SNIFF_LINES))
        parser = detect_parser(head)
    else:
        parser = get_parser(fmt)

    ctx = ParseContext(file=str(path), year=year, tz=tz)
    stats = ParseStats(file=str(path), parser=parser.name)
    events: list[LogEvent] = []
    with _open(path) as fh:
        for line_no, line in _numbered(fh):
            stats.lines_total += 1
            event = parser.parse_line(line, line_no, ctx)
            if event is None:
                stats.skipped += 1
            else:
                events.append(event)
    stats.events = len(events)
    return events, stats


def _numbered(fh: TextIO) -> Iterator[tuple[int, str]]:
    for line_no, line in enumerate(fh, start=1):
        stripped = line.rstrip("\r\n")
        if stripped.strip():
            yield line_no, stripped
