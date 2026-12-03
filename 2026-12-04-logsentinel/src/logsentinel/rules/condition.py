"""``condition`` ifadeleri için küçük bir özyinelemeli iniş (recursive descent) ayrıştırıcısı.

Dilbilgisi (Sigma'nın kullanılan alt kümesi)::

    expr     := and_expr ("or" and_expr)*
    and_expr := not_expr ("and" not_expr)*
    not_expr := "not" not_expr | atom
    atom     := "(" expr ")" | quant | NAME
    quant    := ("1" | "all") "of" (PATTERN | "them")

``PATTERN`` sonunda ``*`` bulunabilen bir seçim adıdır (ör. ``selection_*``).
Ayrıştırıcı ifadeyi doğrudan çağrılabilir bir yüklemeye derler; bilinmeyen seçim adları
yükleme anında hata verir, böylece hatalı kural çalışma zamanına ulaşmaz.
"""

from __future__ import annotations

import fnmatch
import re
from collections.abc import Callable, Mapping

from logsentinel.models import LogEvent

Predicate = Callable[[LogEvent], bool]

_TOKEN = re.compile(r"\s*(?:(?P<paren>[()])|(?P<word>[A-Za-z0-9_*\-]+))")
_KEYWORDS = {"and", "or", "not", "of", "them", "all"}


class ConditionError(ValueError):
    """Koşul ifadesi sözdizimsel ya da anlamsal olarak hatalı."""


def tokenize(text: str) -> list[str]:
    tokens: list[str] = []
    pos = 0
    text = text.rstrip()
    while pos < len(text):
        m = _TOKEN.match(text, pos)
        if not m or m.end() == pos:
            raise ConditionError(f"beklenmeyen karakter {pos}. konumda: {text[pos:]!r}")
        tokens.append(m["paren"] or m["word"])
        pos = m.end()
    if not tokens:
        raise ConditionError("koşul boş olamaz")
    return tokens


def compile_condition(text: str, selections: Mapping[str, Predicate]) -> Predicate:
    """Koşul metnini, seçim yüklemlerini kullanan tek bir yükleme derler."""
    parser = _ConditionParser(tokenize(text), selections)
    predicate = parser.parse_expr()
    if parser.peek() is not None:
        raise ConditionError(f"fazladan simge: {parser.peek()!r}")
    return predicate


class _ConditionParser:
    def __init__(self, tokens: list[str], selections: Mapping[str, Predicate]) -> None:
        self._tokens = tokens
        self._pos = 0
        self._selections = selections

    def peek(self) -> str | None:
        return self._tokens[self._pos] if self._pos < len(self._tokens) else None

    def _next(self) -> str:
        token = self.peek()
        if token is None:
            raise ConditionError("ifade beklenmedik şekilde bitti")
        self._pos += 1
        return token

    def _accept(self, keyword: str) -> bool:
        token = self.peek()
        if token is not None and token.lower() == keyword:
            self._pos += 1
            return True
        return False

    def parse_expr(self) -> Predicate:
        parts = [self._parse_and()]
        while self._accept("or"):
            parts.append(self._parse_and())
        if len(parts) == 1:
            return parts[0]
        return lambda e: any(p(e) for p in parts)

    def _parse_and(self) -> Predicate:
        parts = [self._parse_not()]
        while self._accept("and"):
            parts.append(self._parse_not())
        if len(parts) == 1:
            return parts[0]
        return lambda e: all(p(e) for p in parts)

    def _parse_not(self) -> Predicate:
        if self._accept("not"):
            inner = self._parse_not()
            return lambda e: not inner(e)
        return self._parse_atom()

    def _parse_atom(self) -> Predicate:
        token = self._next()
        if token == "(":
            inner = self.parse_expr()
            if self.peek() is None or self._next() != ")":
                raise ConditionError("kapanmamış parantez")
            return inner
        if token == ")":
            raise ConditionError("beklenmeyen ')'")
        if token.lower() in ("1", "all") and (nxt := self.peek()) and nxt.lower() == "of":
            self._pos += 1
            return self._parse_quantifier(quantifier=token.lower())
        if token.lower() in _KEYWORDS:
            raise ConditionError(f"beklenmeyen anahtar sözcük: {token!r}")
        if "*" in token:
            raise ConditionError(
                f"joker karakter yalnızca '1 of'/'all of' ile kullanılabilir: {token}"
            )
        if token not in self._selections:
            raise ConditionError(f"tanımsız seçim: {token!r}")
        return self._selections[token]

    def _parse_quantifier(self, quantifier: str) -> Predicate:
        target = self._next()
        if target.lower() == "them":
            names = list(self._selections)
        else:
            names = [n for n in self._selections if fnmatch.fnmatchcase(n, target)]
        if not names:
            raise ConditionError(f"'{target}' hiçbir seçimle eşleşmiyor")
        chosen = [self._selections[n] for n in names]
        if quantifier == "all":
            return lambda e: all(p(e) for p in chosen)
        return lambda e: any(p(e) for p in chosen)
