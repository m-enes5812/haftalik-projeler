"""Linux syslog ayrıştırıcısı: auth.log (sshd, sudo, useradd/usermod) ve UFW/iptables.

Aynı dosyada (ör. ``/var/log/syslog``) hem kimlik doğrulama hem güvenlik duvarı satırları
bulunabildiği için tek ayrıştırıcı satır başına kaynağı belirler: ``auth`` veya ``firewall``.
"""

from __future__ import annotations

import re
from datetime import datetime

from logsentinel.models import FieldValue, LogEvent
from logsentinel.parsers.base import ParseContext, Parser

_PROG = r"(?P<prog>[\w\-./()]+?)(?:\[(?P<pid>\d+)\])?:\s"
_TRADITIONAL = re.compile(
    r"^(?P<ts>[A-Z][a-z]{2}\s+\d{1,2}\s\d{2}:\d{2}:\d{2})\s+(?P<host>\S+)\s+"
    + _PROG
    + r"(?P<msg>.*)$"
)
_ISO = re.compile(
    r"^(?P<ts>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)\s+"
    r"(?P<host>\S+)\s+" + _PROG + r"(?P<msg>.*)$"
)

_SSH_FAILED = re.compile(
    r"^Failed (?P<method>\S+) for (?P<invalid>invalid user )?(?P<user>.*?) "
    r"from (?P<ip>[\da-fA-F:.]+) port (?P<port>\d+)"
)
_SSH_ACCEPTED = re.compile(
    r"^Accepted (?P<method>\S+) for (?P<user>\S+) from (?P<ip>[\da-fA-F:.]+) port (?P<port>\d+)"
)
_SSH_INVALID = re.compile(
    r"^Invalid user (?P<user>.*?) from (?P<ip>[\da-fA-F:.]+)(?: port (?P<port>\d+))?$"
)
_SSH_MAX_AUTH = re.compile(
    r"^error: maximum authentication attempts exceeded for (?P<invalid>invalid user )?"
    r"(?P<user>\S+) from (?P<ip>[\da-fA-F:.]+) port (?P<port>\d+)"
)
_SUDO = re.compile(r"^\s*(?P<user>\S+) : (?P<rest>.*)$")
_USERADD = re.compile(r"^new user: name=(?P<user>[^,]+), UID=(?P<uid>\d+)")
# usermod aynı işlem için bir de "to shadow group" satırı yazar; onu saymak bulguyu
# ikiler, bu yüzden yalnızca /etc/group satırı olay olarak alınır.
_USERMOD_GROUP = re.compile(r"^add '(?P<user>[^']+)' to group '(?P<group>[^']+)'")
_GPASSWD_GROUP = re.compile(r"^user (?P<user>\S+) added by (?P<actor>\S+) to group (?P<group>\S+)")
_UFW_ACTION = re.compile(r"\[UFW (?P<action>[A-Z]+)\]")
_KV = re.compile(r"(?P<key>[A-Z]+)=(?P<value>\S*)")

_MONTHS = {
    m: i
    for i, m in enumerate(
        ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"),
        start=1,
    )
}


class SyslogParser(Parser):
    name = "syslog"

    def sniff(self, line: str) -> bool:
        return bool(_TRADITIONAL.match(line) or _ISO.match(line))

    def parse_line(self, line: str, line_no: int, ctx: ParseContext) -> LogEvent | None:
        header = _TRADITIONAL.match(line)
        if header:
            ts = self._traditional_timestamp(header["ts"], ctx)
        else:
            header = _ISO.match(line)
            if not header:
                return None
            ts = datetime.fromisoformat(header["ts"].replace("Z", "+00:00"))
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=ctx.tz)

        prog = header["prog"]
        msg = header["msg"]
        parsed = self._dispatch(prog, msg)
        if parsed is None:
            return None
        source, fields = parsed
        fields["host"] = header["host"]
        fields["program"] = prog
        return LogEvent(
            timestamp=ts, source=source, fields=fields, raw=line, file=ctx.file, line_no=line_no
        )

    # -- zaman damgası -------------------------------------------------------------------

    @staticmethod
    def _traditional_timestamp(text: str, ctx: ParseContext) -> datetime:
        month_name, day, clock = text.split()
        month = _MONTHS[month_name]
        # Klasik syslog yıl yazmaz; aralıktan ocağa geçişte yılı ilerletiyoruz.
        if ctx.last_month is not None and month < ctx.last_month:
            ctx.year += 1
        ctx.last_month = month
        hour, minute, second = (int(p) for p in clock.split(":"))
        return datetime(ctx.year, month, int(day), hour, minute, second, tzinfo=ctx.tz)

    # -- mesaj gövdesi -------------------------------------------------------------------

    def _dispatch(self, prog: str, msg: str) -> tuple[str, dict[str, FieldValue]] | None:
        if prog == "sshd" or prog.startswith("sshd-"):
            fields = _parse_sshd(msg)
            return ("auth", fields) if fields else None
        if prog == "sudo":
            fields = _parse_sudo(msg)
            return ("auth", fields) if fields else None
        if prog in ("useradd", "usermod", "gpasswd"):
            fields = _parse_account(msg)
            return ("auth", fields) if fields else None
        if prog == "kernel" and "SRC=" in msg:
            fields = _parse_firewall(msg)
            return ("firewall", fields) if fields else None
        return None


def _parse_sshd(msg: str) -> dict[str, FieldValue] | None:
    if m := _SSH_FAILED.match(msg):
        return {
            "action": "failed_login",
            "method": m["method"],
            "user": m["user"],
            "invalid_user": "true" if m["invalid"] else "false",
            "src_ip": m["ip"],
            "src_port": int(m["port"]),
        }
    if m := _SSH_ACCEPTED.match(msg):
        return {
            "action": "accepted_login",
            "method": m["method"],
            "user": m["user"],
            "src_ip": m["ip"],
            "src_port": int(m["port"]),
        }
    if m := _SSH_INVALID.match(msg):
        fields: dict[str, FieldValue] = {
            "action": "invalid_user",
            "user": m["user"],
            "src_ip": m["ip"],
        }
        if m["port"]:
            fields["src_port"] = int(m["port"])
        return fields
    if m := _SSH_MAX_AUTH.match(msg):
        return {
            "action": "max_auth_exceeded",
            "user": m["user"],
            "invalid_user": "true" if m["invalid"] else "false",
            "src_ip": m["ip"],
            "src_port": int(m["port"]),
        }
    return None


def _parse_sudo(msg: str) -> dict[str, FieldValue] | None:
    """``enes : TTY=pts/0 ; PWD=/home/enes ; USER=root ; COMMAND=/bin/bash`` biçimi.

    ``USER=`` anahtarı komutun hangi kullanıcı olarak çalıştığını (hedef) gösterir;
    satırın başındaki ad ise komutu çalıştıran kişidir.
    """
    m = _SUDO.match(msg)
    if not m:
        return None
    kv: dict[str, str] = {}
    failure: str | None = None
    for part in (p.strip() for p in m["rest"].split(" ; ")):
        key, sep, value = part.partition("=")
        if sep and key.isupper():
            kv[key] = value
        elif "incorrect password" in part:
            failure = part
    if failure is None and "COMMAND" not in kv:
        return None
    fields: dict[str, FieldValue] = {
        "action": "sudo_auth_failure" if failure else "sudo_command",
        "user": m["user"],
        "target_user": kv.get("USER", "root"),
        "command": kv.get("COMMAND", ""),
        "tty": kv.get("TTY", ""),
        "pwd": kv.get("PWD", ""),
    }
    if failure:
        fields["detail"] = failure
    return fields


def _parse_account(msg: str) -> dict[str, FieldValue] | None:
    if m := _USERADD.match(msg):
        return {"action": "user_created", "user": m["user"], "uid": int(m["uid"])}
    if m := _USERMOD_GROUP.match(msg):
        return {"action": "group_member_added", "user": m["user"], "group": m["group"]}
    if m := _GPASSWD_GROUP.match(msg):
        return {
            "action": "group_member_added",
            "user": m["user"],
            "group": m["group"],
            "actor": m["actor"],
        }
    return None


def _parse_firewall(msg: str) -> dict[str, FieldValue] | None:
    kv = {m["key"]: m["value"] for m in _KV.finditer(msg)}
    if "SRC" not in kv or "DST" not in kv:
        return None
    action = _UFW_ACTION.search(msg)
    fields: dict[str, FieldValue] = {
        "fw_action": action["action"].lower() if action else "log",
        "src_ip": kv["SRC"],
        "dst_ip": kv["DST"],
        "proto": kv.get("PROTO", "").lower(),
        "in_iface": kv.get("IN", ""),
    }
    for key, name in (("SPT", "src_port"), ("DPT", "dst_port")):
        if kv.get(key, "").isdigit():
            fields[name] = int(kv[key])
    return fields
