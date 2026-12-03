"""Kurallarda kullanılan MITRE ATT&CK (Enterprise) tekniklerinin yerel kataloğu.

Kural yükleyici, kuralda yazılan teknik kimliklerini bu katalogla doğrular; böylece
``T1110.01`` gibi yazım hataları çalışma zamanından önce yakalanır. Katalog bilerek
küçük tutuldu: yalnızca bu araçla tespit edilebilen tekniklerin karşılığı var.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Technique:
    id: str
    name: str
    tactics: tuple[str, ...]

    @property
    def url(self) -> str:
        return "https://attack.mitre.org/techniques/" + self.id.replace(".", "/") + "/"


# Taktiklerin ATT&CK matrisindeki sırası (rapor özetini bu sırayla gösteriyoruz).
TACTIC_ORDER: tuple[str, ...] = (
    "Reconnaissance",
    "Initial Access",
    "Execution",
    "Persistence",
    "Privilege Escalation",
    "Defense Evasion",
    "Credential Access",
    "Discovery",
    "Lateral Movement",
    "Impact",
)

_TECHNIQUES: tuple[Technique, ...] = (
    Technique("T1046", "Network Service Discovery", ("Discovery",)),
    Technique("T1059.001", "Command and Scripting Interpreter: PowerShell", ("Execution",)),
    Technique("T1059.004", "Command and Scripting Interpreter: Unix Shell", ("Execution",)),
    Technique("T1070.001", "Indicator Removal: Clear Windows Event Logs", ("Defense Evasion",)),
    Technique("T1078", "Valid Accounts", ("Initial Access", "Persistence", "Defense Evasion")),
    Technique("T1083", "File and Directory Discovery", ("Discovery",)),
    Technique("T1098", "Account Manipulation", ("Persistence", "Privilege Escalation")),
    Technique("T1110", "Brute Force", ("Credential Access",)),
    Technique("T1110.001", "Brute Force: Password Guessing", ("Credential Access",)),
    Technique("T1110.003", "Brute Force: Password Spraying", ("Credential Access",)),
    Technique("T1136.001", "Create Account: Local Account", ("Persistence",)),
    Technique("T1190", "Exploit Public-Facing Application", ("Initial Access",)),
    Technique("T1543.003", "Create or Modify System Process: Windows Service", ("Persistence",)),
    Technique(
        "T1548.003",
        "Abuse Elevation Control Mechanism: Sudo and Sudo Caching",
        ("Privilege Escalation", "Defense Evasion"),
    ),
    Technique("T1595.002", "Active Scanning: Vulnerability Scanning", ("Reconnaissance",)),
    Technique("T1595.003", "Active Scanning: Wordlist Scanning", ("Reconnaissance",)),
)

CATALOG: dict[str, Technique] = {t.id: t for t in _TECHNIQUES}


def lookup(technique_id: str) -> Technique:
    """Teknik kimliğini katalogda arar; bilinmiyorsa ``KeyError`` fırlatır."""
    return CATALOG[technique_id.upper()]


def tactics_for(technique_ids: list[str]) -> list[str]:
    """Teknik listesinin kapsadığı taktikleri matris sırasında, tekrarsız döndürür."""
    found = {tactic for tid in technique_ids for tactic in lookup(tid).tactics}
    return [t for t in TACTIC_ORDER if t in found]
