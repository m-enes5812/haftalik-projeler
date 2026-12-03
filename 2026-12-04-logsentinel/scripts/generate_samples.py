"""Örnek log setlerini üretir (deterministik; sabit tohumlu rastgelelik).

    python scripts/generate_samples.py          # dosyaları yeniden yazar
    python scripts/generate_samples.py --check  # depodaki dosyalar güncel mi? (CI)

``samples/attack/`` her yerleşik kuralı en az bir kez tetikleyen saldırı senaryolarını,
``samples/benign/`` ise hiçbir kuralı tetiklememesi gereken olağan trafiği içerir.
Saldırgan adresleri belgeleme için ayrılmış TEST-NET aralıklarındandır (RFC 5737).
"""

from __future__ import annotations

import json
import random
import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "samples"
BASE = datetime(2026, 12, 3, 8, 0, 0, tzinfo=UTC)
HOST = "web01"

BRUTE_IP = "203.0.113.45"
SPRAY_IP = "198.51.100.23"
SCAN_IP = "198.51.100.77"
PROBE_IP = "192.0.2.14"
WEB_IP = "203.0.113.200"
WEB_LOGIN_IP = "198.51.100.150"
WIN_IP = "203.0.113.80"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)


# -- yardımcılar ---------------------------------------------------------------------------


def syslog_ts(ts: datetime) -> str:
    # Klasik syslog: gün tek haneliyse boşlukla hizalanır ("Dec  3").
    return f"{ts:%b} {ts.day:>2} {ts:%H:%M:%S}"


def auth_line(ts: datetime, prog: str, pid: int, msg: str) -> tuple[datetime, str]:
    return ts, f"{syslog_ts(ts)} {HOST} {prog}[{pid}]: {msg}"


def ufw_line(ts: datetime, src: str, dpt: int, proto: str = "TCP", action: str = "BLOCK") -> str:
    iso = ts.isoformat(timespec="microseconds")
    spt = 40000 + dpt % 20000
    return (
        f"{iso} {HOST} kernel: [{int(ts.timestamp()) % 100000}.123456] [UFW {action}] IN=eth0 "
        f"OUT= MAC=52:54:00:12:34:56:52:54:00:65:43:21:08:00 SRC={src} DST=10.0.0.5 LEN=44 "
        f"TOS=0x00 PREC=0x00 TTL=50 ID=54321 PROTO={proto} SPT={spt} DPT={dpt} WINDOW=1024 "
        f"RES=0x00 SYN URGP=0"
    )


def nginx_line(
    ts: datetime,
    ip: str,
    method: str,
    path: str,
    status: int,
    ua: str = USER_AGENT,
    size: int = 512,
) -> str:
    stamp = ts.astimezone(UTC).strftime("%d/%b/%Y:%H:%M:%S +0000")
    return f'{ip} - - [{stamp}] "{method} {path} HTTP/1.1" {status} {size} "-" "{ua}"'


def win_event(
    ts: datetime,
    event_id: int,
    data: dict[str, object],
    channel: str = "Security",
    provider: str = "Microsoft-Windows-Security-Auditing",
) -> str:
    doc = {
        "Event": {
            "#attributes": {"xmlns": "http://schemas.microsoft.com/win/2004/08/events/event"},
            "System": {
                "Provider": {"#attributes": {"Name": provider}},
                "EventID": event_id,
                "TimeCreated": {
                    "#attributes": {"SystemTime": ts.strftime("%Y-%m-%dT%H:%M:%S.%fZ")}
                },
                "Channel": channel,
                "Computer": "WS01.corp.local",
            },
            "EventData": data,
        }
    }
    return json.dumps(doc, ensure_ascii=False)


def every(start: datetime, seconds: float, count: int) -> Iterator[datetime]:
    for i in range(count):
        yield start + timedelta(seconds=seconds * i)


# -- auth.log ------------------------------------------------------------------------------


def benign_auth(rng: random.Random, start: datetime) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    users = ["enes", "deploy", "ayse"]
    t = start
    for _ in range(12):
        t += timedelta(minutes=rng.randint(7, 25))
        user = rng.choice(users)
        ip = f"10.0.0.{rng.randint(20, 60)}"
        pid = rng.randint(2000, 9000)
        port = rng.randint(40000, 60000)
        out.append(
            auth_line(
                t,
                "sshd",
                pid,
                f"Accepted publickey for {user} from {ip} port {port} ssh2: ED25519 "
                "SHA256:q9X2m3bJk1",
            )
        )
        out.append(
            auth_line(
                t,
                "sshd",
                pid,
                f"pam_unix(sshd:session): session opened for user {user}(uid=1000) by (uid=0)",
            )
        )
    # Parolasını bir kez yanlış yazıp sonra giren kullanıcı (eşiğin altında kalmalı)
    t += timedelta(minutes=3)
    out.append(
        auth_line(t, "sshd", 4100, "Failed password for ayse from 10.0.0.31 port 51000 ssh2")
    )
    out.append(
        auth_line(
            t + timedelta(seconds=6),
            "sshd",
            4100,
            "Accepted password for ayse from 10.0.0.31 port 51000 ssh2",
        )
    )
    out.append(
        auth_line(
            t + timedelta(minutes=2),
            "sudo",
            4200,
            "    enes : TTY=pts/0 ; PWD=/home/enes ; USER=root ; COMMAND=/usr/bin/apt update",
        )
    )
    out.append(
        auth_line(
            t + timedelta(minutes=2, seconds=1),
            "sudo",
            4200,
            "pam_unix(sudo:session): session opened for user root(uid=0) by enes(uid=1000)",
        )
    )
    out.append(
        auth_line(
            t + timedelta(minutes=5),
            "CRON",
            4300,
            "pam_unix(cron:session): session opened for user root(uid=0) by (uid=0)",
        )
    )
    return out


def attack_auth(rng: random.Random) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    # 1) Kaba kuvvet: 40 deneme, ~3 sn arayla, ardından root parolası tutuyor.
    start = BASE + timedelta(hours=1)
    for i, ts in enumerate(every(start, 3, 40)):
        user = "root" if i % 4 else "admin"
        invalid = "invalid user " if user == "admin" else ""
        port = 50000 + i
        out.append(
            auth_line(
                ts,
                "sshd",
                7000 + i,
                f"Failed password for {invalid}{user} from {BRUTE_IP} port {port} ssh2",
            )
        )
    success = start + timedelta(seconds=125)
    out.append(
        auth_line(
            success, "sshd", 7100, f"Accepted password for root from {BRUTE_IP} port 50999 ssh2"
        )
    )
    # 2) Saldırgan oturumda: arka kapı hesabı ve sudo grubuna ekleme
    out.append(
        auth_line(
            success + timedelta(minutes=2),
            "useradd",
            7200,
            "new user: name=sysupdate, UID=1002, GID=1002, home=/home/sysupdate, "
            "shell=/bin/bash, from=/dev/pts/1",
        )
    )
    out.append(
        auth_line(
            success + timedelta(minutes=2, seconds=5),
            "usermod",
            7201,
            "add 'sysupdate' to group 'sudo'",
        )
    )
    out.append(
        auth_line(
            success + timedelta(minutes=2, seconds=5),
            "usermod",
            7201,
            "add 'sysupdate' to shadow group 'sudo'",
        )
    )
    # 3) Parola püskürtme: farklı kullanıcı adları, her birine 1 deneme
    spray = BASE + timedelta(hours=2, minutes=10)
    for i, user in enumerate(["oracle", "postgres", "test", "ubuntu", "git", "jenkins", "ftpuser"]):
        ts = spray + timedelta(seconds=40 * i)
        out.append(
            auth_line(ts, "sshd", 7300 + i, f"Invalid user {user} from {SPRAY_IP} port {41000 + i}")
        )
        out.append(
            auth_line(
                ts + timedelta(seconds=2),
                "sshd",
                7300 + i,
                f"Failed password for invalid user {user} from {SPRAY_IP} port {41000 + i} ssh2",
            )
        )
    # 4) İçeride: sudo parola hataları ve root kabuğu
    inside = BASE + timedelta(hours=3)
    for i in range(3):
        out.append(
            auth_line(
                inside + timedelta(seconds=20 * i),
                "sudo",
                7400,
                "    deploy : 3 incorrect password attempts ; TTY=pts/2 ; PWD=/home/deploy ; "
                "USER=root ; COMMAND=/bin/su",
            )
        )
    out.append(
        auth_line(
            inside + timedelta(minutes=5),
            "sudo",
            7401,
            "    enes : TTY=pts/0 ; PWD=/home/enes ; USER=root ; COMMAND=/bin/bash",
        )
    )
    out.append(
        auth_line(
            inside + timedelta(minutes=6),
            "sshd",
            7402,
            f"error: maximum authentication attempts exceeded for root from {BRUTE_IP} port 52000 "
            "ssh2 [preauth]",
        )
    )
    return out


# -- ufw -----------------------------------------------------------------------------------


def benign_ufw(rng: random.Random, start: datetime) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    t = start
    for _ in range(25):
        t += timedelta(minutes=rng.randint(3, 15))
        octets = [rng.choice([45, 80, 91, 185]), *(rng.randint(1, 254) for _ in range(3))]
        src = ".".join(map(str, octets))
        out.append((t, ufw_line(t, src, rng.choice([22, 80, 443, 8080, 3389, 23]))))
    return out


POWERSHELL_EXE = r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"


def attack_ufw(rng: random.Random) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    # nmap benzeri SYN taraması: 60 farklı port, 0.5 sn arayla
    ports = [*rng.sample(range(1, 10000), 55), 22, 80, 443, 3306, 8080]
    for ts, port in zip(every(BASE + timedelta(hours=4), 0.5, len(ports)), ports, strict=True):
        out.append((ts, ufw_line(ts, SCAN_IP, port)))
    # Yönetim servislerini yoklayan bot: RDP/SMB/Redis/MSSQL
    for i, port in enumerate([3389, 445, 6379, 1433, 3389, 5900, 23]):
        ts = BASE + timedelta(hours=4, minutes=20, seconds=45 * i)
        out.append((ts, ufw_line(ts, PROBE_IP, port)))
    return out


# -- nginx ---------------------------------------------------------------------------------

PAGES = [
    "/",
    "/menu",
    "/hakkimizda",
    "/iletisim",
    "/static/app.css",
    "/static/app.js",
    "/api/products?page=2",
    "/favicon.ico",
]


def benign_nginx(rng: random.Random, start: datetime) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    t = start
    for _ in range(120):
        t += timedelta(seconds=rng.randint(5, 90))
        ip = f"88.{rng.randint(230, 250)}.{rng.randint(1, 254)}.{rng.randint(1, 254)}"
        path = rng.choice(PAGES)
        status = 404 if path == "/favicon.ico" else 200
        out.append((t, nginx_line(t, ip, "GET", path, status, size=rng.randint(300, 40000))))
    # Birkaç meşru giriş denemesi
    for i in range(3):
        ts = t + timedelta(minutes=1, seconds=30 * i)
        out.append((ts, nginx_line(ts, "88.240.10.10", "POST", "/login", 302 if i == 2 else 401)))
    return out


WORDLIST = [
    "admin",
    "administrator",
    "backup",
    "old",
    "test",
    "dev",
    "api",
    "uploads",
    "images",
    "tmp",
    "phpmyadmin",
    "pma",
    "cgi-bin",
    "console",
    "dashboard",
    "private",
    "secret",
    "db",
    "sql",
    "logs",
    "config",
    "install",
    "setup",
    "cms",
    "portal",
    "staging",
    "beta",
    "v1",
    "v2",
    "docs",
]


def attack_nginx(rng: random.Random) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    start = BASE + timedelta(hours=5)
    # Nikto taraması (UA) + hassas dosya yoklama
    nikto = "Mozilla/5.00 (Nikto/2.5.0) (Evasions:None) (Test:000001)"
    for i, path in enumerate(
        ["/", "/.env", "/.git/config", "/server-status", "/phpinfo.php", "/backup.sql"]
    ):
        ts = start + timedelta(seconds=i)
        out.append((ts, nginx_line(ts, WEB_IP, "GET", path, 404, ua=nikto)))
    # gobuster dizin taraması (UA'sı tarayıcı gibi gizlenmiş): 30 farklı yol, 1 dakika içinde
    for ts, word in zip(
        every(start + timedelta(minutes=5), 1.5, len(WORDLIST)), WORDLIST, strict=True
    ):
        out.append((ts, nginx_line(ts, WEB_IP, "GET", f"/{word}/", 404)))
    # SQL enjeksiyonu (URL kodlu) ve dizin geçişi
    sqli = [
        "/api/products?id=1%27%20UNION%20SELECT%20username,password%20FROM%20users--",
        "/api/products?id=1'%20OR%20'1'='1",
        "/search?q=1%27%3BSELECT%20pg_sleep(5)--",
    ]
    for i, path in enumerate(sqli):
        ts = start + timedelta(minutes=8, seconds=10 * i)
        out.append((ts, nginx_line(ts, WEB_IP, "GET", path, 500)))
    for i, path in enumerate(
        ["/download?file=../../../../etc/passwd", "/static/..%252f..%252f..%252fwindows/win.ini"]
    ):
        ts = start + timedelta(minutes=9, seconds=10 * i)
        out.append((ts, nginx_line(ts, WEB_IP, "GET", path, 400)))
    # WordPress giriş kaba kuvveti
    for i, ts in enumerate(every(start + timedelta(minutes=20), 4, 25)):
        out.append(
            (
                ts,
                nginx_line(
                    ts,
                    WEB_LOGIN_IP,
                    "POST",
                    "/wp-login.php",
                    200 if i < 24 else 302,
                    ua="Mozilla/5.0",
                ),
            )
        )
    # Log içine HTML enjeksiyonu denemesi: raporda kaçışlanmalı
    ts = start + timedelta(minutes=30)
    out.append(
        (
            ts,
            nginx_line(
                ts,
                WEB_IP,
                "GET",
                "/<script>alert(1)</script>",
                404,
                ua="sqlmap/1.8#stable (https://sqlmap.org)",
            ),
        )
    )
    return out


# -- windows -------------------------------------------------------------------------------


def benign_windows(rng: random.Random, start: datetime) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    t = start
    for _ in range(20):
        t += timedelta(minutes=rng.randint(5, 30))
        user = rng.choice(["enes", "ayse", "svc_backup"])
        out.append(
            (
                t,
                win_event(
                    t,
                    4624,
                    {
                        "TargetUserName": user,
                        "TargetDomainName": "CORP",
                        "LogonType": 3,
                        "IpAddress": f"10.0.1.{rng.randint(10, 90)}",
                        "WorkstationName": "WS02",
                    },
                ),
            )
        )
    out.append(
        (
            t,
            win_event(
                t + timedelta(seconds=10),
                4625,
                {
                    "TargetUserName": "ayse",
                    "LogonType": 2,
                    "IpAddress": "127.0.0.1",
                    "Status": "0xc000006d",
                    "SubStatus": "0xc000006a",
                },
            ),
        )
    )
    out.append(
        (
            t,
            win_event(
                t + timedelta(seconds=40),
                4688,
                {
                    "SubjectUserName": "enes",
                    "NewProcessName": POWERSHELL_EXE,
                    "CommandLine": "powershell.exe -NoProfile -ExecutionPolicy Bypass -File "
                    "C:\\scripts\\yedek.ps1",
                },
            ),
        )
    )
    return out


def attack_windows(rng: random.Random) -> list[tuple[datetime, str]]:
    out: list[tuple[datetime, str]] = []
    start = BASE + timedelta(hours=6)
    users = ["Administrator", "admin", "administrator", "user", "test"]
    for i, ts in enumerate(every(start, 2, 18)):
        out.append(
            (
                ts,
                win_event(
                    ts,
                    4625,
                    {
                        "TargetUserName": users[i % len(users)],
                        "TargetDomainName": "WS01",
                        "LogonType": 3,
                        "IpAddress": WIN_IP,
                        "IpPort": 50000 + i,
                        "Status": "0xc000006d",
                        "SubStatus": "0xc000006a",
                    },
                ),
            )
        )
    ok = start + timedelta(minutes=1)
    out.append(
        (
            ok,
            win_event(
                ok, 4624, {"TargetUserName": "Administrator", "LogonType": 3, "IpAddress": WIN_IP}
            ),
        )
    )
    out.append(
        (
            ok,
            win_event(
                ok + timedelta(minutes=1),
                4720,
                {"TargetUserName": "helpdesk2", "SubjectUserName": "Administrator"},
            ),
        )
    )
    out.append(
        (
            ok,
            win_event(
                ok + timedelta(minutes=1, seconds=5),
                4732,
                {
                    "TargetUserName": "Administrators",
                    "MemberName": "-",
                    "MemberSid": "S-1-5-21-1004336348-1177238915-682003330-1003",
                    "SubjectUserName": "Administrator",
                },
            ),
        )
    )
    out.append(
        (
            ok,
            win_event(
                ok + timedelta(minutes=3),
                7045,
                {
                    "ServiceName": "PSEXESVC",
                    "ImagePath": "%SystemRoot%\\PSEXESVC.exe",
                    "ServiceType": "user mode service",
                    "StartType": "demand start",
                    "AccountName": "LocalSystem",
                },
                channel="System",
                provider="Service Control Manager",
            ),
        )
    )
    encoded = "SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQAIABOAGUAdAAuAFcAZQBiAEMAbABpAGUAbgB0ACkA"
    out.append(
        (
            ok,
            win_event(
                ok + timedelta(minutes=4),
                4688,
                {
                    "SubjectUserName": "Administrator",
                    "NewProcessName": POWERSHELL_EXE,
                    "CommandLine": f"powershell.exe -nop -w hidden -enc {encoded}",
                },
            ),
        )
    )
    out.append(
        (
            ok,
            win_event(
                ok + timedelta(minutes=10),
                1102,
                {"SubjectUserName": "Administrator", "SubjectDomainName": "WS01"},
                provider="Microsoft-Windows-Eventlog",
            ),
        )
    )
    return out


# -- çıktı ---------------------------------------------------------------------------------


def sorted_lines(items: list[tuple[datetime, str]]) -> list[str]:
    return [line for _, line in sorted(items, key=lambda x: x[0])]


def build() -> dict[Path, str]:
    """Her örnek dosyanın yolunu ve beklenen içeriğini döndürür."""
    files: dict[Path, list[tuple[datetime, str]]] = {}
    rng = random.Random(20261204)
    files[ROOT / "benign" / "auth.log"] = benign_auth(rng, BASE)
    files[ROOT / "benign" / "ufw.log"] = benign_ufw(rng, BASE)
    files[ROOT / "benign" / "access.log"] = benign_nginx(rng, BASE)
    files[ROOT / "benign" / "security.jsonl"] = benign_windows(rng, BASE)

    rng = random.Random(4242)
    files[ROOT / "attack" / "auth.log"] = benign_auth(rng, BASE) + attack_auth(rng)
    files[ROOT / "attack" / "ufw.log"] = benign_ufw(rng, BASE) + attack_ufw(rng)
    files[ROOT / "attack" / "access.log"] = benign_nginx(rng, BASE) + attack_nginx(rng)
    files[ROOT / "attack" / "security.jsonl"] = benign_windows(rng, BASE) + attack_windows(rng)
    return {path: "\n".join(sorted_lines(items)) + "\n" for path, items in files.items()}


def main(argv: list[str]) -> int:
    check = "--check" in argv
    stale: list[str] = []
    for path, content in build().items():
        name = path.relative_to(ROOT.parent).as_posix()
        if check:
            current = path.read_bytes().decode("utf-8") if path.exists() else None
            if current != content:
                stale.append(name)
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8", newline="\n")
        print(f"{name}: {content.count(chr(10))} satır")
    if stale:
        print("Güncel olmayan örnek dosyalar (betiği yeniden çalıştırın):", *stale, sep="\n  ")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
