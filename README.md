<div align="center">

<img src="assets/logo_1_transparent.png" alt="Anthology Vessel Logo" width="110" />

# Anthology for Vessel

**Vessel için İlk Resmi & Referans Native TypeScript Eklenti Deposu**

[![Vessel Native](https://img.shields.io/badge/Vessel-Native%20TypeScript-0EA5E9?style=for-the-badge)](https://github.com/falsisdev/Vessel)
[![Version](https://img.shields.io/badge/Sürüm-1.1.0-2563EB?style=for-the-badge)](#-eklenti-kataloğu-34-eklenti)
[![Plugins](https://img.shields.io/badge/Eklentiler-34%20Aktif%20Kaynak-10B981?style=for-the-badge)](#-eklenti-kataloğu-34-eklenti)
[![Strict TypeScript](https://img.shields.io/badge/TypeScript-oxc%20%2B%20QuickJS%20Strict-3178C6?style=for-the-badge)](#-reference-architecture--vessel-sdk-guide-english)
[![License](https://img.shields.io/badge/Lisans-GPL--3.0-F59E0B?style=for-the-badge)](LICENSE)

[Hızlı Kurulum](#-30-saniyede-hızlı-kurulum) • [Canlı TV & Ayarlar](#-canlı-tv-ve-eklenti-ayarları) • [34 Eklenti Kataloğu](#-eklenti-kataloğu-34-eklenti) • [Developer SDK Guide (EN)](#-reference-architecture--vessel-sdk-guide-english)

</div>

---

**Anthology for Vessel**, Türk kullanıcılara yönelik Canlı TV, Film, Dizi, Türk TV Ağları, Yeşilçam ve Anime arşivini **Vessel**'ın kendi native TypeScript eklenti mimarisi (`vessel.*` SDK + `oxc` + `rquickjs` sandbox) için baştan aşağı tip güvenli biçimde sunan bağımsız eklenti deposudur.

> [!NOTE]
> Vessel, Stremio/Nuvio/CloudStream eklentilerini uyumluluk katmanıyla çalıştırabilse de bu depo **yalnızca Vessel native TypeScript eklenti standardı** kullanılarak geliştirilmiştir. Statik Stremio JSON şişkinliği içermez; hem son kullanıcılar için yüksek hızlı akışlar sunar hem de Vessel için ilk resmi **referans eklenti mimarisi** örneğini oluşturur.

---

## ⚡ 30 Saniyede Hızlı Kurulum

Vessel uygulaması içinde **Extensions (Eklentiler) → Add Repository** bölümünden aşağıdaki yöntemlerden birini kullanın:

| Yöntem                          | Adres / Komut                                                                 | Açıklama                                                      |
| ------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **GitHub Shorthand (Önerilen)** | `gh:falsisdev/anthology-vessel`                                               | Vessel doğrudan `main` dalındaki `repo.json` indeksini çözer  |
| **Tek Tık Deep Link**           | `vessel://install?src=gh:falsisdev/anthology-vessel`                          | Tarayıcıdan doğrudan Vessel ekleme penceresini açar           |
| **Doğrudan Ham `repo.json`**    | `https://raw.githubusercontent.com/falsisdev/anthology-vessel/main/repo.json` | Manuel veya alternatif mirror kurulumu için                   |
| **Yerel Geliştirici Modu**      | **Extensions → Inspect Source** → klasör seçin                                | Tek bir eklenti (`plugins/anthology-tv`) veya tüm repo dizini |

---

## 📡 Canlı TV ve Eklenti Ayarları

`anthology-tv`, Anthology'nin 7 ayrı canlı kategorisini (**Canlı Spor, Ulusal Kanallar, Canlı Haber, Sinema Kanalları, Belgesel & Çocuk, Müzik & Eğlence, Yerel & Diğer**) tek bir birleşik Vessel eklentisinde toplar ve **388 kanal** için temiz kanal adı, kategori ile yayın dili bilgisini sunar.

### Ayarlanabilir Eklenti Parametreleri (`settingsSchema`)

- **`anthology-plus` (`Anthology+` Birleşik TMDB & Stream Motoru):**
  - **Kaynak Anahtarları (`toggle`):** `enableVixolity`, `enableVidlink` _(varsayılan kapalı)_, `enableHdFilmDelisi`, `enableSinemaCx`, `enableAnimecix`, `enableSeicode` _(varsayılan kapalı)_, `enableSonAnime`
  - **Sunucu Adresleri (`text`):** `anthologyLiveUrl`, `vidlinkMirror`
- **`anthology-tv` (`Anthology TV`):**
  - `anthologyLiveUrl`, `anthologyLiveUsername`, `anthologyLivePassword` (`secret`), `preferredSportSource` (`select`)
- **`turkce-altyazi` (`Türkçe Altyazı` — OpenSubtitles Sağlayıcısı):**
  - Harici TMDB/IMDb/bölüm eşleşmesi için OpenSubtitles REST (`gunzip` + `windows-1254`) & Stremio v3 Türkçe altyazı araması
- **`anizium` (`Anizium`):**
  - `aniziumEmail` & `aniziumPassword`: Anizium API oturum doğrulaması için isteğe bağlı hesap bilgileri
- **Site tabanlı VOD eklentileri:**
  - `mirrorUrl`: Alan adı engellenen siteler için özel güncel mirror URL girişi

---

## 🛠️ Reference Architecture & Vessel SDK Guide (English)

`anthology-vessel` is designed as a clean reference implementation for developers building native TypeScript repositories for **Vessel** (`crates/vessel-plugin-rt`).

### Repository & Bundle Layout

```text
anthology-vessel/
├── repo.json                 # Generated RepoIndex listing all 34 plugin directories
├── config.json               # Central remote configuration (mirror URLs, API overrides)
├── data/canli.m3u            # Source M3U playlist converted into plugins/anthology-tv/channels-data.ts
├── types/vessel.d.ts         # Exact TypeScript declarations aligned with vessel-domain & vessel-plugin-rt
├── core/                     # Shared runtime utilities (http, config, text, quality, tmdb, live-tv, exact-tmdb-sources, ...)
├── extractors/               # Reusable host extractors (closeload, okru, pilavyer, vidmoly, vixolity, ...)
├── plugins/<id>/             # Canonical self-contained plugin folders synced in-place by scripts/sync-plugins.ts
│   ├── manifest.json         # Vessel schemaVersion: 1 manifest (capabilities, domains, uiModules, settingsSchema)
│   ├── index.ts              # Plugin entry exporting definePlugin(...)
│   └── shared/...            # Only the core/extractor files imported by this plugin (no ../ escapes)
└── scripts/
    ├── sync-plugins.ts       # Traces static imports from core/ & extractors/ & builds plugins/<id>/shared + repo.json
    ├── validate-repo.ts      # Validates schemas, domain policies, config dotPaths, uiModules, and oxc compliance
    ├── pack-plugins.ts       # Builds dist/<id>.plugin.vessel ZIP packages on demand
    ├── vessel-mock.ts        # Faithful Node host mock implementing "vessel" SDK + DomainPolicy + archive
    ├── test-unit.ts          # Offline unit assertions for text, quality, M3U, subtitles, toggles, extractors
    └── test-smoke.ts         # Live end-to-end smoke runner across all 34 plugins
```

### Native Plugin Contract (`manifest.json` + `definePlugin`)

Every Vessel native plugin package under `plugins/<id>/` contains:

1. **`manifest.json`** (`schemaVersion: 1`):
   - `id`, `name`, `version`, `entry` (`"index.ts"`)
   - `capabilities`: subset of `["vod", "live_tv", "search", "subtitles", "extractor", "stream", "debrid"]`
   - `contentTypes`: `["movie", "series", "anime", "live"]` (note: `MediaSummary.type` and `MediaDetail.type` remain strictly `"movie" | "series" | "live"`, with `isAnime: true` set on anime items)
   - `domains`: explicit allowlist of every host the plugin queries (`allowAnyHttps` stays `false`)
   - `uiModules`: declarative Studio UI DSL surfaces (`home_widget`, `live_tv_widget`, ...) backed by `renderModule`
   - `settingsSchema`: declarative settings UI (`text`, `secret`, `toggle`, `select`) read via `storage.getSetting(key)`

2. **`index.ts`** exporting `definePlugin(...)` from `"vessel"`:
   - `getHomeFeed(cursor?)` → `{ sections: HomeSection[] }`
   - `search(query, filters, page)` → `{ items: MediaSummary[], hasMore: boolean }`
   - `getDetails(nativeId)` → `MediaDetail` (with `seasons`, `episodes`, optional `externalIds`, `trailerUrl`)
   - `getSeasonEpisodes?(nativeId, season)` → lazy episode loading
   - `getStreams(streamId)` → `{ streams: StreamCandidate[] }`
   - `searchSubtitles?(query)` / `resolveSubtitle?(subtitleId)` → `SubtitleResult` (for subtitle plugins like `turkce-altyazi`)
   - `renderModule?(moduleId, context)` → `UiDslDocument` (for Studio UI modules)

3. **Vessel Sandbox Rules (`oxc` + `rquickjs`):**
   - Author in **erasable TypeScript** (`erasableSyntaxOnly: true`, `isolatedModules: true`, `verbatimModuleSyntax: true`): avoid `enum`, `namespace`, parameter properties, and CommonJS `require`.
   - Use **native SDK modules only**: `import { definePlugin, http, html, crypto, storage, unpack, evalWithEnv } from "vessel"`. Never bundle Node built-ins or `cheerio`/`axios`.
   - Never swallow `[VesselDomainBlockedError]` inside `try/catch`; rethrow it so Vessel can prompt the user to grant access to newly discovered mirror domains.
   - Do not import `.json` files inside QuickJS ESM graphs; `scripts/sync-plugins.ts` converts `data/canli.m3u` into a clean `.ts` module (`channels-data.ts`).

### Local Development & Verification

```bash
npm install
npm test                  # Strict tsc --noEmit + sync + manifest/AST validation + unit assertions
npm run test:smoke        # Live smoke tests across all 34 plugins
npm run test:smoke -- anthology-tv anizium turkce-altyazi
npm run pack              # Optional .plugin.vessel archives in dist/
```

---

## 🤝 Ekosistem, Katkıda Bulunanlar & Yasal Uyarı

- **Geliştirici & Bakım:** [falsisdev](https://github.com/falsisdev)
- **Katkıda Bulunanlar:** `Mustafa Esat Temel (metemel)` (`liderfilmizle`, `youtube-dizifilm`), `iptv-org`
- **İlgili Projeler:**
  - [Vessel](https://github.com/falsisdev/Vessel) — Rust + QuickJS + libmpv medya uygulaması
  - [Anthology](https://github.com/falsisdev/anthology) — Nuvio & Stremio klasik JS eklenti deposu
  - [Anthology DAV](https://github.com/falsisdev/anthology-dav) — WebDAV köprüsü

> **Yasal Uyarı:** `anthology-vessel`, hiçbir video veya medya dosyasını kendi sunucularında barındırmaz. Tüm eklentiler yalnızca halka açık üçüncü taraf web kaynaklarından teknik akış çözümleri üreten açık kaynak kodlu TypeScript adaptörleridir.
