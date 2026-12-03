"""Ayrıştırıcıların ortak sözleşmesi."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import UTC, tzinfo

from logsentinel.models import LogEvent


@dataclass(slots=True)
class ParseContext:
    """Dosya başına ayrıştırma bağlamı.

    Klasik syslog satırları yıl ve saat dilimi içermez; bu bilgiler bağlamdan gelir.
    ``last_month`` aralık→ocak geçişinde yılı bir artırmak için tutulur.
    """

    file: str
    year: int
    tz: tzinfo = field(default=UTC)
    last_month: int | None = None


class Parser(ABC):
    """Bir log biçimini ``LogEvent`` nesnelerine çeviren ayrıştırıcı."""

    #: CLI'daki ``--format`` değeri ve raporlarda görünen ad.
    name: str = ""

    @abstractmethod
    def parse_line(self, line: str, line_no: int, ctx: ParseContext) -> LogEvent | None:
        """Satırı ayrıştırır; tanınmayan satırlar için ``None`` döner."""

    @abstractmethod
    def sniff(self, line: str) -> bool:
        """Satırın bu biçime ait görünüp görünmediğini hızlıca söyler (otomatik algılama)."""
