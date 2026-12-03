# LogSentinel

Kural tabanlı güvenlik log analiz motoru. Linux kimlik doğrulama (`auth.log`), UFW güvenlik duvarı, Nginx erişim ve Windows Güvenlik/Sistem olay loglarını okur. Sigma benzeri YAML kurallarla SSH kaba kuvvet, parola püskürtme, port taraması, SQL enjeksiyonu, log temizleme gibi saldırı izlerini bulur. Her bulgu MITRE ATT&CK tekniklerine eşlenir. Sonuçlar terminal tablosu, JSON ve tek dosyalık HTML rapor olarak alınır.

![HTML rapor](docs/rapor.png)

## Çözdüğü problem

Küçük bir ekip ya da tek kişilik bir sunucu sahibi için SIEM kurmak ağır bir iş. Loglar yine de oradadır, ama binlerce satırın içinden "203.0.113.45 iki dakikada 40 kez root parolası denedi, sonra içeri girdi ve sudo grubuna kullanıcı ekledi" hikâyesini elle çıkarmak zordur. `grep` tek satırı yakalar, eşik ve zaman penceresi isteyen örüntüleri (kaba kuvvet, tarama) yakalayamaz.

LogSentinel tek komutla çalışır ve şunları yapar:

- Log biçimini dosyanın ilk satırlarından kendisi tanır (syslog, nginx combined, Windows JSONL). `.gz` arşivlerini de açar.
- Kuralları YAML'da tutar. Yeni bir tespit eklemek için kod yazmak gerekmez.
- Tek olaylık kuralların yanında **kayan pencere + eşik + farklı değer sayımı** (ör. "10 dakikada 5 farklı kullanıcı adı") destekler.
- Bulguları ATT&CK taktik/teknikleriyle etiketler, örnek log satırlarını dosya:satır bilgisiyle rapora koyar.
- `--fail-on high` ile CI/cron içinde bekçi olarak kullanılabilir: eşik aşılırsa çıkış kodu 1 olur.

## Mimari

```mermaid
flowchart LR
    subgraph Girdi
        A[auth.log / ufw.log]:::f
        B[access.log]:::f
        C[security.jsonl]:::f
    end
    subgraph parsers["parsers (biçim tanıma + ayrıştırma)"]
        D{detect_parser}
        E[SyslogParser]
        F[NginxParser]
        G[WindowsParser]
    end
    subgraph rules["rules (YAML -> derlenmiş yüklem)"]
        H[loader + pydantic şeması]
        I[matchers: contains / re / cidr / gt ...]
        J[condition ayrıştırıcısı]
    end
    K[DetectionEngine<br/>pencere + eşik + distinct]
    L[service.scan]
    M[mitre kataloğu]
    subgraph reporting
        N[rich konsol]
        O[JSON]
        P[HTML / Jinja2]
    end
    Q[cli - Typer]

    A & B & C --> D --> E & F & G --> L
    H --> I & J --> K
    L --> K --> L
    M --> L
    Q --> L --> N & O & P
    classDef f fill:#1f2937,color:#fff
```

| Katman | Modül | Sorumluluk |
|---|---|---|
| Model | `models.py` | `LogEvent`, `Finding`, `Severity`, `ParseStats`. Diğer katmanlar yalnızca bu tiplerle konuşur. |
| Ayrıştırma | `parsers/` | Her biçim satırı `LogEvent`'e çevirir ve alanları normalleştirir (`action`, `src_ip`, `user`...). Tanınmayan satır atlanır ve sayılır. |
| Kurallar | `rules/` | YAML'ı pydantic ile doğrular. Seçimleri ve `condition` ifadesini **yükleme anında** tek bir Python yüklemine derler. |
| Motor | `engine.py` | Olayları zamana göre sıralar, kural başına gruplar, kayan pencerede eşiği kontrol eder. |
| Servis | `service.py` | Dosyaları bulur, okur, motoru çalıştırır, seviye/taktik sayımlarını hesaplar. |
| Raporlama | `reporting/` | Konsol tablosu, sürümlü JSON şeması (`schema_version`), autoescape açık HTML şablonu. |
| Arayüz | `cli.py` | `scan`, `rules list`, `rules validate`, `version` komutları ve çıkış kodları. |

## Desteklenen loglar ve yerleşik kurallar

22 yerleşik kural `src/logsentinel/builtin_rules/` altında duruyor:

| Kaynak | Kural | Önem | ATT&CK |
|---|---|---|---|
| auth | `ssh-brute-force` (5 dk'da 10+ hatalı giriş) | high | T1110.001 |
| auth | `ssh-password-spraying` (10 dk'da 5+ farklı kullanıcı adı) | high | T1110.003 |
| auth | `ssh-root-login` | high | T1078 |
| auth | `ssh-login-from-public-ip-with-password` | medium | T1078 |
| auth | `sudo-interactive-shell` | medium | T1548.003, T1059.004 |
| auth | `sudo-auth-failure` | medium | T1548.003 |
| auth | `linux-user-created` | medium | T1136.001 |
| auth | `linux-user-added-to-admin-group` | high | T1098 |
| firewall | `port-scan` (1 dk'da 15+ farklı hedef port) | medium | T1046 |
| firewall | `blocked-admin-service-access` | low | T1046 |
| nginx | `web-scanner-user-agent` (sqlmap, nikto, nuclei...) | medium | T1595.002 |
| nginx | `web-directory-bruteforce` (1 dk'da 20+ farklı yolda 404) | medium | T1595.003 |
| nginx | `web-sql-injection` | high | T1190 |
| nginx | `web-path-traversal` | high | T1190, T1083 |
| nginx | `web-sensitive-file-probe` (`.env`, `.git/config`...) | medium | T1595.003 |
| nginx | `web-login-bruteforce` | high | T1110.001 |
| windows | `win-logon-brute-force` (4625) | high | T1110 |
| windows | `win-security-log-cleared` (1102) | critical | T1070.001 |
| windows | `win-user-created` (4720) | medium | T1136.001 |
| windows | `win-added-to-privileged-group` (4728/4732/4756) | high | T1098 |
| windows | `win-service-installed` (7045) | medium | T1543.003 |
| windows | `win-encoded-powershell` (4688, `-enc`) | high | T1059.001 |

Windows olayları JSON Lines olarak beklenir. Her satır, `Get-WinEvent ... | ConvertTo-Json -Compress` ya da EVTX dönüştürücülerinin ürettiği `Event.System` / `Event.EventData` yapısında bir olaydır.

### Kural yazımı

Örnek (yerleşik kuralın iç ağı dışlayan bir varyantı):

```yaml
id: ssh-password-spraying-external
title: SSH parola püskürtme (çok kullanıcı adı)
severity: high            # info | low | medium | high | critical
logsource: auth           # auth | firewall | nginx | windows
mitre: [T1110.003]
falsepositives:
  - Aynı NAT arkasındaki çok sayıda kullanıcının yanlış parola girmesi
detection:
  attempt:
    action: [failed_login, invalid_user]   # liste = herhangi biri
  internal:
    src_ip|cidr: [10.0.0.0/8, 192.168.0.0/16]
  condition: attempt and not internal
aggregation:
  group_by: [src_ip]
  window: 10m
  threshold: 5
  distinct: user          # olay sayısı yerine farklı kullanıcı adı sayısı
```

- Değiştiriciler: `contains`, `startswith`, `endswith`, `re`, `cidr`, `gt`, `gte`, `lt`, `lte`, `exists`, `all` (ör. `url|contains|all: [union, select]`). Metin karşılaştırmaları büyük/küçük harf duyarsızdır.
- `condition` dili: `and`, `or`, `not`, parantez, `1 of selection_*`, `all of them`.
- Hatalı kural (bilinmeyen alan değiştiricisi, tanımsız seçim, kapanmamış parantez, bilinmeyen ATT&CK kimliği) tarama başlamadan reddedilir. `logsentinel rules validate <dizin>` bunu CI'da kontrol etmek için var.

## Kurulum

### Docker ile

```bash
cd 2026-12-04-logsentinel
docker compose run --rm logsentinel          # samples/attack taranır, raporlar ./reports altına yazılır
cp .env.example .env                         # kendi log dizininiz için LOG_DIR, LOG_TZ ... ayarlayın
```

İmaj iki aşamalıdır. Çalışma katmanında yalnızca sanal ortam bulunur ve uygulama root olmayan `sentinel` (uid 10001) kullanıcısıyla çalışır. Linux'ta `./reports` dizinine yazma izni gerekirse `docker compose run --rm --user "$(id -u):$(id -g)" logsentinel` kullanın.

Tek seferlik kullanım:

```bash
docker build -t logsentinel .
docker run --rm -v /var/log:/logs:ro logsentinel scan /logs/auth.log --tz Europe/Istanbul
```

### Yerel geliştirme

[uv](https://docs.astral.sh/uv/) gerekir (Python 3.12'yi kendisi indirebilir).

```bash
cd 2026-12-04-logsentinel
uv sync
uv run logsentinel --help
```

## Testler ve kalite kontrolleri

```bash
uv run pytest --cov=logsentinel            # 186 test, kapsam eşiği %85 (şu an ~%99)
uv run ruff check . && uv run ruff format --check .
uv run mypy                                # strict
uv run python scripts/generate_samples.py --check
```

- **Birim testleri:** her ayrıştırıcı (gerçek log satırı örnekleriyle), değiştiriciler, `condition` ayrıştırıcısı (öncelik, parantez, hata mesajları), kural şeması ve pencere/eşik motoru (eşik altı, pencere dışı, sessizlik sonrası yeni dalga, sırasız girdi, `distinct`).
- **Uçtan uca testler:** `samples/attack` üzerinde 22 yerleşik kuralın **her biri** en az bir kez tetiklenmeli. `samples/benign` üzerinde **hiç** bulgu çıkmamalı. Bu iki test birlikte hem kaçırılan tespiti hem yanlış alarmı yakalar. CLI testleri çıkış kodlarını, JSON şemasını ve HTML'de XSS kaçışını kontrol eder.
- **Örnek veri:** `samples/` elle yazılmadı. `scripts/generate_samples.py` sabit tohumla üretir ve CI'da `--check` ile depodaki dosyaların betikle aynı olduğu doğrulanır.

GitHub Actions iş akışı (`.github/workflows/logsentinel.yml`) yalnızca bu klasör değişince çalışır: ruff, format, mypy, pytest + kapsam, örnek veri tutarlılığı, kural doğrulama, saldırı/temiz örnek taramaları ve Docker imajının derlenip konteyner içinde tarama yapması. Raporlar ve `coverage.xml` artifact olarak saklanır.

## Örnek kullanım

```console
$ uv run logsentinel scan samples/attack --year 2026 --json reports/rapor.json --html reports/rapor.html --fail-on high
Ayrıştırılan dosyalar
┌───────────────────────────────┬─────────┬──────┬─────────┐
│ Dosya                         │ Biçim   │ Olay │ Atlanan │
├───────────────────────────────┼─────────┼──────┼─────────┤
│ samples/attack/access.log     │ nginx   │  190 │       0 │
│ samples/attack/auth.log       │ syslog  │   77 │      15 │
│ samples/attack/security.jsonl │ windows │   46 │       0 │
│ samples/attack/ufw.log        │ syslog  │   92 │       0 │
└───────────────────────────────┴─────────┴──────┴─────────┘
Bulgular (23)
┌──────────┬────────────────────────────────────────────────────────────┬───────────────────────┬──────┬─────────────────────┬──────────────────────┐
│ Önem     │ Kural                                                      │ Grup                  │ Olay │ İlk görülme (UTC)   │ ATT&CK               │
├──────────┼────────────────────────────────────────────────────────────┼───────────────────────┼──────┼─────────────────────┼──────────────────────┤
│ critical │ Güvenlik olay günlüğü temizlendi (1102)                    │ -                     │    1 │ 2026-12-03 14:11:00 │ T1070.001            │
│          │ win-security-log-cleared                                   │                       │      │                     │                      │
│ high     │ SSH parola tahmini (kaba kuvvet)                           │ src_ip=203.0.113.45   │   40 │ 2026-12-03 09:00:00 │ T1110.001            │
│          │ ssh-brute-force                                            │                       │      │                     │                      │
│ high     │ SSH ile doğrudan root girişi                               │ -                     │    1 │ 2026-12-03 09:02:05 │ T1078                │
│          │ ssh-root-login                                             │                       │      │                     │                      │
│ high     │ Kullanıcı yönetici grubuna eklendi                         │ -                     │    1 │ 2026-12-03 09:04:10 │ T1098                │
│          │ linux-user-added-to-admin-group                            │                       │      │                     │                      │
│ high     │ SSH parola püskürtme (çok kullanıcı adı)                   │ src_ip=198.51.100.23  │   14 │ 2026-12-03 10:10:00 │ T1110.003            │
│          │ ssh-password-spraying                                      │                       │      │                     │                      │
│ ...                                                                                                                                               │
└──────────┴────────────────────────────────────────────────────────────┴───────────────────────┴──────┴─────────────────────┴──────────────────────┘
Özet: critical: 1, high: 10, medium: 11, low: 1
JSON rapor: reports/rapor.json
HTML rapor: reports/rapor.html
$ echo $?
1
```

Diğer komutlar:

```bash
uv run logsentinel scan /var/log/nginx/access.log.2.gz -f nginx --min-severity medium
uv run logsentinel scan logs/ --no-builtin -r kurallarim/ --tz +03:00
uv run logsentinel rules list
uv run logsentinel rules validate kurallarim/
```

Çıkış kodları: `0` başarılı, `1` `--fail-on` eşiği aşıldı, `2` kullanım/girdi hatası (bulunamayan dosya, hatalı kural, geçersiz seçenek).

JSON raporun özeti:

```json
{
  "schema_version": 1,
  "summary": {
    "files": 4, "events": 405, "skipped_lines": 15, "rules": 22, "findings": 23,
    "by_severity": {"critical": 1, "high": 10, "medium": 11, "low": 1, "info": 0},
    "by_tactic": {"Credential Access": 4, "Persistence": 7, "Defense Evasion": 5, "...": 0}
  },
  "findings": [
    {
      "rule_id": "ssh-brute-force", "severity": "high", "event_count": 40,
      "group": {"src_ip": "203.0.113.45"},
      "mitre": [{"id": "T1110.001", "name": "Brute Force: Password Guessing",
                 "tactics": ["Credential Access"], "url": "https://attack.mitre.org/techniques/T1110/001/"}],
      "samples": [{"file": "samples/attack/auth.log", "line": 5, "raw": "Dec  3 09:00:00 web01 sshd[7000]: Failed password ..."}]
    }
  ]
}
```

## Tasarım kararları

- **Kurallar veri, motor kod.** Tespit mantığı YAML'da durur ve Sigma'ya yakın bir sözdizimi kullanır. Güvenlik ekipleri bu biçimi zaten bilir. Motor değişmeden kural eklenip çıkarılabilir. Kural setinin tamamı pydantic ile doğrulanır ve yüklenirken derlenir. Böylece yazım hatası taramanın ortasında değil, en başta yakalanır.
- **Normalleştirilmiş alanlar.** Ayrıştırıcılar farklı biçimleri ortak alan adlarına (`action`, `src_ip`, `user`, `status`, `event_id`...) indirger. Kurallar ham satırla değil bu alanlarla çalışır. Ham satır yalnızca rapordaki örnekler için saklanır.
- **Kendi `condition` ayrıştırıcısı.** `eval` ya da harici bir ifade kütüphanesi yerine küçük bir özyinelemeli iniş ayrıştırıcısı kullanılıyor. Dil bilinçli olarak dar tutuldu ve hata mesajları Türkçe, konum bilgisi veriyor.
- **Bulgular dalga dalga.** Eşik aşıldıktan sonra gelen olaylar aynı bulguya eklenir. Pencere süresince sessizlik olursa bulgu kapanır, sonraki saldırı dalgası yeni bir bulgu açar. Böylece 2000 hatalı giriş 1990 ayrı uyarıya dönüşmez.
- **Yılsız syslog zaman damgaları.** `Dec  3 09:00:00` yıl içermez. Yıl `--year` ile verilir. Dosyada Aralık'tan Ocak'a geçiş görülürse yıl otomatik artırılır. Saat dilimi olmayan loglar `--tz` ile yorumlanır ve her şey UTC'ye çevrilir.
- **ATT&CK kataloğu yerel.** Kullanılan tekniklerin ad/taktik bilgisi pakette gömülü durur. Araç çevrimdışı çalışır ve bilinmeyen teknik kimliği kural doğrulamasında hata verir.
- **HTML rapor tek dosya.** CSS gömülüdür, dış kaynak yüklenmez, Jinja2 autoescape açıktır. Log satırları saldırgan kontrolündeki veri (ör. User-Agent içinde `<script>`) olduğu için bu bir zorunluluk. Bu durum bir testle de güvenceye alındı.
- **Örnek veri üretici betikle.** Saldırı ve temiz örnekler sabit tohumlu bir betikle üretilir. Temiz örnek, kuralların yanlış alarm vermediğini kanıtlamak için yanıltıcı ama masum olaylar da içerir: iç ağdan anahtarla giriş, parolasını bir kez yanlış giren kullanıcı, `favicon.ico` 404'leri, birkaç başarısız web girişi.

## Geliştirilebilecekler

- Akış (tail -f) modu ve durum saklama. Şu an toplu (batch) analiz yapılıyor.
- EVTX dosyalarını doğrudan okuma (`python-evtx`). Şu an JSONL'e dönüştürülmüş olay bekleniyor.
- Sigma kurallarının bir alt kümesini doğrudan içe aktaran dönüştürücü.
- Kurallar arası korelasyon (ör. "kaba kuvvet + aynı IP'den başarılı giriş" tek kritik bulgu).
- IP itibar / GeoIP zenginleştirme, sonuçları Slack/e-posta ile bildirme.
- Çok büyük loglar için olayları belleğe almadan, zaman sıralı akışla işleme.
