from __future__ import annotations

from typing import Any

import pytest

from logsentinel.rules.matchers import SelectionError, compile_selection
from tests.conftest import EventFactory


def matches(spec: Any, make_event: EventFactory, **fields: Any) -> bool:
    return compile_selection("sel", spec)(make_event(**fields))


@pytest.mark.parametrize(
    ("spec", "fields", "expected"),
    [
        ({"user": "Root"}, {"user": "root"}, True),  # eşitlik büyük/küçük harf duyarsız
        ({"user": "root"}, {"user": "rooter"}, False),
        ({"user": ["admin", "root"]}, {"user": "root"}, True),  # liste = VEYA
        ({"status": 404}, {"status": 404}, True),
        ({"user|contains": "DM"}, {"user": "admin"}, True),
        ({"path|startswith": "/wp-"}, {"path": "/wp-login.php"}, True),
        ({"path|endswith": ".env"}, {"path": "/app/.env"}, True),
        ({"path|endswith": ".env"}, {"path": "/app/.envrc"}, False),
        ({"cmd|re": r"(?i)-enc\s+\w+"}, {"cmd": "powershell -ENC AAAA"}, True),
        ({"src_ip|cidr": "10.0.0.0/8"}, {"src_ip": "10.1.2.3"}, True),
        ({"src_ip|cidr": "10.0.0.0/8"}, {"src_ip": "192.0.2.1"}, False),
        ({"src_ip|cidr": "10.0.0.0/8"}, {"src_ip": "bozuk"}, False),
        ({"status|gte": 400}, {"status": 404}, True),
        ({"status|gt": 404}, {"status": 404}, False),
        ({"status|lt": 300}, {"status": "200"}, True),  # metin sayıya çevrilir
        ({"status|lte": 300}, {"status": "yok"}, False),
        ({"status|gte": 1.5}, {"status": 2}, True),
        ({"tty|exists": True}, {"tty": "pts/0"}, True),
        ({"tty|exists": True}, {}, False),
        ({"tty|exists": False}, {}, True),
        ({"cmd|contains|all": ["curl", "| sh"]}, {"cmd": "curl x | sh"}, True),
        ({"cmd|contains|all": ["curl", "| sh"]}, {"cmd": "curl x"}, False),
        ({"user": "root"}, {}, False),  # eksik alan eşleşmez
        ({"source": "auth"}, {}, True),  # olay kaynağı da alan gibi sorgulanabilir
    ],
)
def test_modifiers(
    spec: dict[str, Any], fields: dict[str, Any], expected: bool, make_event: EventFactory
) -> None:
    assert matches(spec, make_event, **fields) is expected


def test_mapping_fields_are_anded(make_event: EventFactory) -> None:
    spec = {"action": "failed_login", "user": "root"}
    assert matches(spec, make_event, action="failed_login", user="root")
    assert not matches(spec, make_event, action="failed_login", user="enes")


def test_list_of_mappings_is_ored(make_event: EventFactory) -> None:
    spec = [{"user": "root"}, {"action": "invalid_user"}]
    assert matches(spec, make_event, user="enes", action="invalid_user")
    assert not matches(spec, make_event, user="enes", action="failed_login")


@pytest.mark.parametrize(
    ("spec", "message"),
    [
        ({}, "boş olamaz"),
        ("metin", "eşleme"),
        ([], "eşleme"),
        ({"|contains": "x"}, "alan adı boş"),
        ({"a|benzer": "x"}, "bilinmeyen değiştirici"),
        ({"a|exists": "evet"}, "true/false"),
        ({"a|contains|startswith": "x"}, "tek bir karşılaştırma"),
        ({"a": []}, "boş olamaz"),
        ({"a": None}, "düz bir metin"),
        ({"a": {"iç": 1}}, "düz bir metin"),
        ({"a|re": "(kapanmamış"}, "düzenli ifade"),
        ({"a|cidr": "300.0.0.0/8"}, "CIDR"),
        ({"a|gt": "on"}, "sayısal"),
        ({"a|gt": True}, "sayısal"),
    ],
)
def test_invalid_selections(spec: Any, message: str) -> None:
    with pytest.raises(SelectionError, match=message):
        compile_selection("sel", spec)
