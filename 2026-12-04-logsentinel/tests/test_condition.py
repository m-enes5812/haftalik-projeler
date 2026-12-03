from __future__ import annotations

import pytest

from logsentinel.models import LogEvent
from logsentinel.rules.condition import ConditionError, compile_condition, tokenize
from tests.conftest import EventFactory


def flag(name: str):  # type: ignore[no-untyped-def]
    return lambda event: event.fields.get(name) == "1"


SELECTIONS = {name: flag(name) for name in ("a", "b", "c", "sel_x", "sel_y", "filter")}


def evaluate(condition: str, event: LogEvent) -> bool:
    return compile_condition(condition, SELECTIONS)(event)


def test_tokenize() -> None:
    assert tokenize("a and (not b)") == ["a", "and", "(", "not", "b", ")"]
    assert tokenize("1 of sel_*") == ["1", "of", "sel_*"]


def test_tokenize_rejects_unknown_characters() -> None:
    with pytest.raises(ConditionError, match="beklenmeyen karakter"):
        tokenize("a && b")


@pytest.mark.parametrize(
    ("condition", "flags", "expected"),
    [
        ("a", {"a"}, True),
        ("a and b", {"a"}, False),
        ("a or b", {"b"}, True),
        ("not a", set(), True),
        ("a and not filter", {"a", "filter"}, False),
        # "and", "or"dan önce bağlanır: a or (b and c)
        ("a or b and c", {"a"}, True),
        ("a or b and c", {"b"}, False),
        ("(a or b) and c", {"a"}, False),
        ("(a or b) and c", {"a", "c"}, True),
        ("not not a", {"a"}, True),
        ("a AND NOT b", {"a"}, True),  # anahtar sözcükler büyük/küçük harf duyarsız
        ("1 of sel_*", {"sel_y"}, True),
        ("1 of sel_*", {"a"}, False),
        ("all of sel_*", {"sel_x"}, False),
        ("all of sel_*", {"sel_x", "sel_y"}, True),
        ("1 of them", {"c"}, True),
        ("all of them and not filter", {"a", "b", "c", "sel_x", "sel_y"}, False),
    ],
)
def test_evaluation(
    condition: str, flags: set[str], expected: bool, make_event: EventFactory
) -> None:
    event = make_event(**dict.fromkeys(flags, "1"))
    assert evaluate(condition, event) is expected


@pytest.mark.parametrize(
    ("condition", "message"),
    [
        ("", "boş"),
        ("a and", "beklenmedik şekilde bitti"),
        ("(a or b", "kapanmamış parantez"),
        ("a or b)", "fazladan"),
        (")", "beklenmeyen"),
        ("and a", "anahtar sözcük"),
        ("a b", "fazladan"),
        ("sel_*", "joker"),
        ("bilinmeyen", "tanımsız seçim"),
        ("A", "tanımsız seçim"),  # seçim adları büyük/küçük harf duyarlı
        ("1 of zz*", "hiçbir seçimle"),
    ],
)
def test_errors(condition: str, message: str) -> None:
    with pytest.raises(ConditionError, match=message):
        compile_condition(condition, SELECTIONS)
