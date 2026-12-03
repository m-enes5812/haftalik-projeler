"""Seçim bloklarını (Sigma ``detection`` altındaki adlandırılmış bloklar) derler.

Bir seçim bloğu şu iki biçimden biridir::

    selection:                 # eşleme: tüm alanlar eşleşmeli (VE)
      action: failed_login
      user|startswith: [adm, root]   # liste: herhangi biri (VEYA)

    selection:                 # eşleme listesi: herhangi bir eşleme (VEYA)
      - event_id: 4720
      - event_id: 4732

Desteklenen değiştiriciler: ``contains``, ``startswith``, ``endswith``, ``re``, ``cidr``,
``gt``, ``gte``, ``lt``, ``lte``, ``exists`` ve listeyi VE'ye çeviren ``all``.
Metin karşılaştırmaları (``re`` hariç) Sigma'daki gibi büyük/küçük harf duyarsızdır.
"""

from __future__ import annotations

import ipaddress
import operator
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from logsentinel.models import FieldValue, LogEvent

ValuePredicate = Callable[[FieldValue], bool]
EventPredicate = Callable[[LogEvent], bool]

_STRING_MODIFIERS = {"contains", "startswith", "endswith"}
_NUMERIC_MODIFIERS: dict[str, Callable[[float, float], bool]] = {
    "gt": operator.gt,
    "gte": operator.ge,
    "lt": operator.lt,
    "lte": operator.le,
}
KNOWN_MODIFIERS = _STRING_MODIFIERS | set(_NUMERIC_MODIFIERS) | {"re", "cidr", "exists", "all"}


class SelectionError(ValueError):
    """Seçim bloğu geçersiz (bilinmeyen değiştirici, bozuk regex, vb.)."""


@dataclass(frozen=True, slots=True)
class FieldMatcher:
    field: str
    predicate: Callable[[FieldValue | None], bool]

    def __call__(self, event: LogEvent) -> bool:
        return self.predicate(event.get(self.field))


def compile_selection(name: str, spec: Any) -> EventPredicate:
    """Bir seçim bloğunu olay üzerinde çalışan tek bir yükleme (predicate) çevirir."""
    if isinstance(spec, dict):
        if not spec:
            raise SelectionError(f"'{name}' seçimi boş olamaz")
        matchers = [_compile_field(key, value) for key, value in spec.items()]
        return lambda event: all(m(event) for m in matchers)
    if isinstance(spec, list) and spec and all(isinstance(item, dict) for item in spec):
        alternatives = [compile_selection(name, item) for item in spec]
        return lambda event: any(alt(event) for alt in alternatives)
    raise SelectionError(f"'{name}' seçimi bir eşleme ya da eşleme listesi olmalı")


def _compile_field(key: str, raw_value: Any) -> FieldMatcher:
    field, *modifiers = str(key).split("|")
    if not field:
        raise SelectionError(f"alan adı boş: '{key}'")
    unknown = [m for m in modifiers if m not in KNOWN_MODIFIERS]
    if unknown:
        raise SelectionError(f"'{key}': bilinmeyen değiştirici {unknown}")

    if "exists" in modifiers:
        if not isinstance(raw_value, bool):
            raise SelectionError(f"'{key}': exists değeri true/false olmalı")
        expected = raw_value
        return FieldMatcher(field, lambda v: (v is not None) == expected)

    require_all = "all" in modifiers
    ops = [m for m in modifiers if m != "all"]
    if len(ops) > 1:
        raise SelectionError(f"'{key}': tek bir karşılaştırma değiştiricisi kullanılabilir")
    op = ops[0] if ops else "equals"

    values = raw_value if isinstance(raw_value, list) else [raw_value]
    if not values:
        raise SelectionError(f"'{key}': değer listesi boş olamaz")
    predicates = [_value_predicate(key, op, v) for v in values]
    combine = all if require_all else any

    def predicate(value: FieldValue | None) -> bool:
        if value is None:
            return False
        return combine(p(value) for p in predicates)

    return FieldMatcher(field, predicate)


def _value_predicate(key: str, op: str, expected: Any) -> ValuePredicate:
    if expected is None or isinstance(expected, (dict, list)):
        raise SelectionError(f"'{key}': değer düz bir metin/sayı olmalı")

    if op == "re":
        try:
            pattern = re.compile(str(expected))
        except re.error as exc:
            raise SelectionError(f"'{key}': geçersiz düzenli ifade: {exc}") from None
        return lambda v: pattern.search(str(v)) is not None

    if op == "cidr":
        try:
            network = ipaddress.ip_network(str(expected), strict=False)
        except ValueError:
            raise SelectionError(f"'{key}': geçersiz CIDR '{expected}'") from None
        return lambda v: _in_network(v, network)

    if op in _NUMERIC_MODIFIERS:
        if isinstance(expected, bool) or not isinstance(expected, (int, float)):
            raise SelectionError(f"'{key}': {op} için sayısal değer gerekli")
        compare = _NUMERIC_MODIFIERS[op]
        threshold = float(expected)

        def numeric(v: FieldValue) -> bool:
            number = _to_number(v)
            return number is not None and compare(number, threshold)

        return numeric

    needle = str(expected).lower()
    if op == "contains":
        return lambda v: needle in str(v).lower()
    if op == "startswith":
        return lambda v: str(v).lower().startswith(needle)
    if op == "endswith":
        return lambda v: str(v).lower().endswith(needle)
    return lambda v: str(v).lower() == needle


def _in_network(value: FieldValue, network: ipaddress.IPv4Network | ipaddress.IPv6Network) -> bool:
    try:
        return ipaddress.ip_address(str(value)) in network
    except ValueError:
        return False


def _to_number(value: FieldValue) -> float | None:
    if isinstance(value, int):
        return float(value)
    try:
        return float(value)
    except ValueError:
        return None
