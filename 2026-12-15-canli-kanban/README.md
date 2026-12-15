# Canlı Kanban

Birden fazla kişinin aynı anda kullanabildiği, gerçek zamanlı bir iş takip panosu. Bir kişi kart ekleyince, kartı sürükleyince ya da düzenleyince değişiklik panoyu açık tutan herkesin ekranına sayfa yenilemeden yansıyor. Panoda kimlerin olduğu da canlı olarak görünüyor.

![Canlı Kanban ekran görüntüsü](docs/ekran.png)

## Çözdüğü problem

Küçük ekipler işleri genellikle ortak bir tabloda ya da sohbet mesajlarında takip eder. Burada üç sorun sık yaşanır:

1. **Bayat görünüm:** Herkes panonun farklı bir sürümüne bakar. "Ben o işi almıştım" tartışmaları buradan çıkar.
2. **Kayıp güncelleme:** İki kişi aynı kartı aynı anda değiştirirse sonra kaydeden, öncekinin yaptığını sessizce siler.
3. **Aşırı yük:** "Yapılıyor" sütununa sınırsız iş yığılır ve darboğaz görünmez olur.

Canlı Kanban bu sorunları şöyle ele alıyor:

- Değişiklikler WebSocket üzerinden anında yayınlanıyor.
- Kartlardaki sürüm alanı (iyimser kilit) aynı anda yapılan değişikliklerin birbirini ezmesini engelliyor.
- Sütun başına WIP (devam eden iş) sınırı konabiliyor ve bu sınır sunucuda zorlanıyor.

## Özellikler

- Pano oluşturma ve listeleme. Her yeni pano "Yapılacak / Yapılıyor (WIP 3) / Tamamlandı" sütunlarıyla başlar.
- Sütun ekleme, yeniden adlandırma, WIP sınırı verme ve silme. İçinde kart olan sütun silinemez.
- Kart ekleme, başlık/açıklama düzenleme ve silme.
- Kartı sürükle-bırak ile taşıma, hem sütun içinde hem sütunlar arasında. Klavyeyle de yapılabilir: `Space` ile kartı al, ok tuşlarıyla taşı, `Space` ile bırak, `Esc` ile vazgeç. `Enter` kartı açar.
- **Canlı güncelleme:** her değişiklik panodaki herkese yayınlanır.
- **Kimler burada:** panodaki kişiler avatar olarak görünür ("2 kişi").
- **Çakışma koruması:**
  - Kartta başkasının yaptığı bir değişikliğin üzerine yazmaya çalışırsan `409` alırsın ve arayüz seni uyarır.
  - Düzenleme penceresi açıkken kart başka biri tarafından değiştirilirse ya da silinirse bunu pencerede görürsün.
- **Kopmaya dayanıklılık:**
  - Bağlantı koparsa istemci üstel geri çekilmeyle yeniden bağlanır.
  - Kaçırdığı olay olursa (revizyon boşluğu) panonun güncel hâlini yeniden ister.
- Açık/koyu tema (sistem ayarına göre).

## Mimari

```mermaid
flowchart LR
  subgraph Tarayici["Tarayıcı (React + Vite)"]
    UI["Bileşenler<br/>BoardView, ColumnView, CardItem"]
    DND["dnd-kit<br/>resolveDrop()"]
    ST["useBoard + boardReducer<br/>(iyimser güncelleme, revizyon takibi)"]
    API["api.ts<br/>REST istemcisi"]
    WS["BoardSocket<br/>yeniden bağlanma"]
    UI --> DND --> ST
    ST --> API
    WS --> ST
  end

  subgraph Sunucu["Sunucu (Fastify)"]
    R["HTTP rotaları<br/>+ hata işleyici"]
    WR["/ws rotası"]
    S["BoardService<br/>(iş kuralları, WIP, sürüm, revizyon)"]
    REPO["BoardRepository<br/>(Prisma)"]
    HUB["RealtimeHub<br/>(odalar, presence, tampon)"]
    R --> S --> REPO
    S -- "commit sonrası olay" --> HUB
    WR --> HUB
  end

  SH[("@kanban/shared<br/>zod şemaları, tipler,<br/>protokol, sıralama")]
  DB[("SQLite<br/>(WAL)")]

  API -- "REST + x-client-id" --> R
  HUB -- "snapshot / event / presence" --> WS
  WS -- "subscribe / resync / ping" --> WR
  REPO --> DB
  SH -.-> Tarayici
  SH -.-> Sunucu
```

### Bir kart taşımasının yolculuğu

```mermaid
sequenceDiagram
  participant A as Ayşe (tarayıcı)
  participant S as Sunucu
  participant DB as SQLite
  participant M as Mehmet (tarayıcı)
  A->>A: Kartı iyimser olarak yeni yerine koy
  A->>S: POST /api/cards/:id/move {toColumnId, afterCardId, expectedVersion}
  S->>DB: BEGIN, pano revizyonu +1, WIP kontrolü,<br/>UPDATE ... WHERE version = expectedVersion
  DB-->>S: COMMIT
  S-->>A: 200 {value: kart, revision}
  S-)A: event card.moved (revision n)
  S-)M: event card.moved (revision n)
  M->>M: Revizyon n-1'den n'ye: uygula
  Note over A,M: Revizyonda boşluk görülürse istemci "resync" ister,<br/>sunucu tam snapshot gönderir.
```

### Katmanlar

| Katman         | Klasör                              | Sorumluluk                                                                              |
| -------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| Ortak sözleşme | `shared/src`                        | zod doğrulama şemaları, DTO tipleri, WebSocket protokolü, kesirli sıralama yardımcıları |
| HTTP           | `server/src/http`                   | Rotalar, gövde doğrulama, hataların tek biçimde JSON'a çevrilmesi                       |
| Servis         | `server/src/services`               | İş kuralları: WIP, iyimser kilit, pano revizyonu, olay yayınlama                        |
| Depo           | `server/src/repositories`           | Prisma sorguları, transaction'lar                                                       |
| Gerçek zaman   | `server/src/realtime`               | WebSocket odaları, presence, abonelik sırasında olay tamponu, heartbeat                 |
| Arayüz durumu  | `web/src/state`                     | Saf reducer (`boardReducer`) + `useBoard` hook'u                                        |
| Arayüz         | `web/src/components`, `web/src/dnd` | Bileşenler, sürükle-bırak hedefini hesaplayan saf fonksiyon                             |

## Kurulum ve çalıştırma

Gereksinim: Node.js 22.12+ (CI'da Node 24 kullanılıyor).

```bash
cd 2026-12-15-canli-kanban
npm ci                              # Prisma istemcisi de üretilir
cp .env.example .env                # Windows: copy .env.example .env
npm run db:migrate -w server        # SQLite şemasını oluştur (server/prisma/dev.db)
npm run dev                         # sunucu :3000, arayüz :5173 (Vite, /api ve /ws proxy)
```

Tarayıcıda `http://localhost:5173` adresini aç. Canlı güncellemeyi görmek için aynı panoyu ikinci bir pencerede (ya da gizli pencerede) aç.

### Üretim derlemesi

```bash
npm run build                       # web/dist + server/dist/index.cjs
npm start                           # tek süreç: API + WebSocket + derlenmiş arayüz (:3000)
```

### Docker

```bash
docker compose up -d --build        # http://localhost:3000
docker compose down                 # veriler kanban-data volume'ünde kalır
```

İmaj üç aşamalı (derleme → üretim bağımlılıkları → çalışma). Konteyner açılışta `prisma migrate deploy` çalıştırıyor, `node` kullanıcısıyla koşuyor ve `/api/health` üzerinden healthcheck veriyor.

### Ortam değişkenleri

| Değişken          | Varsayılan | Açıklama                                                |
| ----------------- | ---------- | ------------------------------------------------------- |
| `PORT`            | `3000`     | Dinlenecek port                                         |
| `HOST`            | `0.0.0.0`  | Dinlenecek adres                                        |
| `LOG_LEVEL`       | `info`     | pino log seviyesi                                       |
| `LOG_PRETTY`      | `false`    | Okunur log (yalnızca geliştirme)                        |
| `DATABASE_URL`    | zorunlu    | `file:` ile başlayan SQLite adresi                      |
| `STATIC_DIR`      | boş        | Derlenmiş arayüz klasörü. Boşsa sadece API + WS sunulur |
| `WS_HEARTBEAT_MS` | `30000`    | Ping aralığı. Cevap vermeyen bağlantılar kapatılır      |

## Testler

```bash
npm run check            # ESLint + Prettier + TypeScript + tüm Vitest testleri
npm run test:coverage    # paket başına kapsam raporu (shared/, server/, web/ altında coverage/)
npm run build && npx playwright install chromium && npm run test:e2e
```

| Paket    | Test                     | Neyi doğruluyor                                                                                                                                                                                                                                                        |
| -------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared` | 14 birim                 | Şemalar, kesirli sıralama (önüne/arkasına/araya ekleme, olmayan çapa)                                                                                                                                                                                                  |
| `server` | 42 (birim + entegrasyon) | Gerçek SQLite üzerinde servis kuralları (WIP, sürüm çakışması, eşzamanlı taşımada tek kazanan, 10 eşzamanlı yazmada kesintisiz revizyon), `inject` ile tüm REST uçları, gerçek port üzerinde iki `ws` istemcisiyle canlı yayın ve presence, hub tamponlama ve sıralama |
| `web`    | 41 (birim + bileşen)     | Reducer, sürükle-bırak hedef hesabı, REST istemcisi, yeniden bağlanma, Testing Library ile pano etkileşimleri (sahte WebSocket ile)                                                                                                                                    |
| E2E      | 3 Playwright             | İki ayrı tarayıcı bağlamında canlı kart ekleme ve fareyle sürükleme, yenilemeden sonra kalıcılık, presence sayısı, canlı düzenleme, WIP reddi ve kartın geri dönmesi                                                                                                   |

Son yerel kapsam (satır): shared %96.8, server %95.5, web %95.3.

## API örnekleri

Tüm mutasyonlar `{ value, revision }` döndürür. İsteği yapan istemcinin kimliği `x-client-id` başlığıyla gönderilirse olaylarda `actorId` olarak görünür.

```bash
# Pano oluştur (varsayılan üç sütunla birlikte tam görüntü döner)
curl -s -X POST localhost:3000/api/boards \
  -H 'content-type: application/json' -d '{"name":"Sprint 12"}'

# Kart ekle
curl -s -X POST localhost:3000/api/boards/<panoId>/cards \
  -H 'content-type: application/json' -H 'x-client-id: terminal' \
  -d '{"columnId":"<sütunId>","title":"Giriş ekranı"}'

# Kartı başka sütuna taşı (afterCardId: null = en üste)
curl -s -X POST localhost:3000/api/cards/<kartId>/move \
  -H 'content-type: application/json' \
  -d '{"toColumnId":"<sütunId>","afterCardId":null,"expectedVersion":1}'

# Kartı sil (iyimser kilitle)
curl -s -X DELETE 'localhost:3000/api/cards/<kartId>?expectedVersion=2'
```

| Yöntem         | Yol                       | Açıklama                                        |
| -------------- | ------------------------- | ----------------------------------------------- |
| GET            | `/api/health`             | Sağlık kontrolü                                 |
| GET / POST     | `/api/boards`             | Panoları listele / oluştur                      |
| GET / PATCH    | `/api/boards/:id`         | Panonun tam görüntüsü / yeniden adlandır        |
| POST           | `/api/boards/:id/columns` | Sütun ekle                                      |
| PATCH / DELETE | `/api/columns/:id`        | Sütunu güncelle (ad, WIP) / sil                 |
| POST           | `/api/boards/:id/cards`   | Kart ekle                                       |
| PATCH / DELETE | `/api/cards/:id`          | Kartı düzenle / sil (`expectedVersion` zorunlu) |
| POST           | `/api/cards/:id/move`     | Kartı taşı                                      |

Hata yanıtları hep aynı biçimde döner:

```json
{
  "error": {
    "code": "CONFLICT",
    "message": "...",
    "details": { "current": { "...": "kartın güncel hâli" } }
  }
}
```

| Kod          | HTTP | Ne zaman                                                                                                                            |
| ------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION` | 400  | Gövde şemaya uymuyorsa (`details`: alan + mesaj) ya da hedef sütun başka panoya aitse                                               |
| `NOT_FOUND`  | 404  | Pano, sütun, kart ya da yol yoksa                                                                                                   |
| `CONFLICT`   | 409  | `expectedVersion` güncel değilse (`details.current` ile), dolu sütun silinmek istenirse ya da çapa kart artık hedef sütunda değilse |
| `WIP_LIMIT`  | 422  | Hedef sütun dolu ise                                                                                                                |

### WebSocket protokolü (`/ws`)

| Yön              | Mesaj                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| İstemci → sunucu | `{"type":"subscribe","boardId","clientId","name"}`, `{"type":"resync"}`, `{"type":"ping"}`             |
| Sunucu → istemci | `snapshot` (tam pano), `event` (revizyonlu tek değişiklik), `presence` (kişi listesi), `pong`, `error` |

Olay türleri: `board.renamed`, `column.created/updated/deleted`, `card.created/updated/moved/deleted`.

## Tasarım kararları

- **Mutasyonlar REST'ten, yayın WebSocket'ten.** Yazma işlemleri doğrulama, durum kodu ve hata gövdesi açısından HTTP'de daha kolay test ediliyor ve gözlemleniyor. WebSocket yalnızca "ne oldu" bilgisini taşıyor. Böylece istemci bağlı olmasa da API kullanılabiliyor; curl ile yapılan değişiklik de tarayıcılara yansıyor.
- **Pano revizyonu + resync.** Her başarılı mutasyon, aynı transaction içinde pano revizyonunu bir artırıyor. Olay commit'ten _sonra_ yayınlanıyor. Yazma kilidi transaction başında alındığı için olaylar revizyon sırasıyla üretiliyor. İstemci `revision === mevcut + 1` olmayan bir olay görürse bir şey kaçırdığını anlıyor ve tam görüntü istiyor. Yeni abone olan bir istemci için hub, snapshot okunurken gelen olayları tamponluyor ve snapshot'tan eski olanları atıyor. Bu yüzden abonelik anında yarış durumu oluşmuyor.
- **Kesirli sıralama (`fractional-indexing`).** Kartların sırası tamsayı yerine sıralanabilir metin anahtarlarıyla tutuluyor. Bir kartı taşımak tek satır güncelliyor ve diğer kartların sırasını yeniden yazmak gerekmiyor. Karşılaştırma bayt sırasıyla (`<`) yapılıyor, `localeCompare` kullanılmıyor, çünkü yerel ayara bağlı sıralama anahtarları bozabilir.
- **Kartta iyimser kilit (`version`).** `UPDATE ... WHERE id = ? AND version = ?` etkilenen satır sayısıyla kontrol ediliyor. Çakışmada sunucu kartın güncel hâlini `details.current` içinde döndürüyor. Testte aynı sürümle yapılan iki eşzamanlı taşımadan yalnızca birinin kazandığı doğrulanıyor.
- **WIP sunucuda zorlanıyor.** Arayüz sayacı gösteriyor, ama kuralı sunucu uyguluyor. İki kişi son boş yere aynı anda kart taşırsa da sınır aşılmıyor.
- **İyimser arayüz, kesin kaynak sunucu.** Taşıma ekranda hemen görünüyor. Sunucu reddederse istemci yerel durumu "bayat" sayıp tam görüntüyü yeniden istiyor; elle geri alma mantığı yazmaya gerek kalmıyor. Kendi olayımız da WS'ten geri geliyor. Revizyonu yalnızca WS olayları ilerletiyor, böylece REST yanıtı ile olay sırası karışmıyor.
- **Saf çekirdek, ince kabuk.** `boardReducer` ve `resolveDrop` React'ten bağımsız saf fonksiyonlar ve ayrı ayrı birim testleri var. `BoardSocket` soket fabrikası enjekte edilerek test ediliyor.
- **SQLite + WAL.** Tek dosya, kurulum yok, Docker volume'üne kolayca bağlanıyor. WAL modu okumaların yazmaları beklememesini sağlıyor. SQLite aynı anda tek yazıcıya izin verdiği için yazma işlemleri depo katmanında süreç içi bir kuyrukla sıraya diziliyor. İlk CI koşusunda 2 çekirdekli makinede 10 eşzamanlı transaction bağlantı havuzunda kilit için yarışıp `busy_timeout`'a takılmıştı; kuyruk bu beklemeyi ortadan kaldırıyor.
- **Tek süreç dağıtım.** Üretimde Fastify derlenmiş arayüzü de sunuyor (SPA fallback ile). `/api/*` altındaki bilinmeyen yollar HTML değil JSON 404 dönüyor.
- **Kimlik yok, ad var.** Kapsamı dar tutmak için oturum açma yok. Ad `localStorage`'da, istemci kimliği sekmeye özel olarak `sessionStorage`'da tutuluyor; aynı kişi iki sekme açarsa iki ayrı katılımcı görünüyor.

## Geliştirilebilecekler

- Kullanıcı hesapları ve pano bazında yetki (okuyucu / düzenleyici).
- Birden fazla sunucu örneği için olayların Redis pub/sub ya da Postgres `LISTEN/NOTIFY` ile dağıtılması (şu an hub süreç içinde).
- Kaçırılan olayları, tam görüntü yerine revizyondan itibaren yeniden oynatmak için olay günlüğü.
- Kartlara atanan kişi, etiket, son tarih ve yorum.
- Sütunları sürükleyerek yeniden sıralama (API `position` alanını zaten tutuyor).
- Kart geçmişi ve geri alma.
- Kartı başka birinin düzenlediğini gösteren "yazıyor..." göstergesi.
