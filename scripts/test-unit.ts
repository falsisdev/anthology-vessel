import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import nodeFs from "node:fs";
import nodePath from "node:path";
import type { PluginManifest } from "vessel";
const { installVesselMockHooks, setActivePluginContext } = await import("./vessel-mock.ts");

installVesselMockHooks();

const { gzipSync } = await import("node:zlib");
const { http, html, crypto, storage, unpack, evalWithEnv } = await import("vessel");
const { clearConfigCache, configString, readToggleSetting } = await import("../core/config.ts");
const { SEICODE_TMDB_MAP } = await import("../core/exact-tmdb-sources.ts");
const { extractCanonicalSportKey, findChannelByNativeId, parseLiveM3uText } = await import(
  "../core/live-tv.ts"
);
const { parseRouteId, pickBestCandidate } = await import("../core/plugin-helpers.ts");
const { tmdbSearch, tmdbBuildMediaDetail } = await import("../core/tmdb.ts");
const { ultraClean, titleSimilarity, parseSeasonEpisode, slugify } = await import(
  "../core/text.ts"
);
const { createStream, sortStreamsByQuality } = await import("../core/quality.ts");
const { channelLangLabel } = await import("../core/epg.ts");
const { isDomainBlockedError } = await import("../core/http.ts");
const { parseVixolitySubtitles } = await import("../extractors/vixolity.ts");
const { extractCloseLoad } = await import("../extractors/closeload.ts");
const { extractPilavyer } = await import("../extractors/pilavyer.ts");
const { decryptAes256Gcm, decryptBysePayload } = await import("../extractors/bysezo.ts");

async function runTests(): Promise<void> {
  // 1. Domain policy gate check
  setActivePluginContext({
    schemaVersion: 1,
    id: "test-plugin",
    name: "Test",
    version: "1.0.0",
    entry: "index.ts",
    capabilities: ["vod"],
    domains: ["example.com", "*.trusted.org"],
  });

  await assert.rejects(
    () => http.get("https://evil.invalid/test"),
    (err: unknown) => isDomainBlockedError(err),
  );
  // Wildcard *.trusted.org must NOT match apex trusted.org (matches Rust security.rs)
  await assert.rejects(
    () => http.get("https://trusted.org/test"),
    (err: unknown) => isDomainBlockedError(err),
  );

  // 2. Text normalization and similarity
  assert.equal(ultraClean("G.O.R.A. - AŞK & Rüzgâr!"), "goraaskruzgar");
  assert.equal(slugify("Kurtlar Vadisi: Pusu"), "kurtlar-vadisi-pusu");
  assert.equal(titleSimilarity("The Matrix", "The Matrix"), 1);
  assert.ok(titleSimilarity("The Matrix", "Matrix") >= 0.5);
  assert.deepEqual(parseSeasonEpisode("Breaking Bad 3. Sezon 7. Bölüm"), {
    season: 3,
    episode: 7,
  });

  // 3. Quality sorting prefers MP4 ties and sets default on first non-embed stream
  const sorted = sortStreamsByQuality([
    createStream({ url: "https://cdn.test/embed", kind: "embed", label: "Embed", quality: "1080p" }),
    createStream({ url: "https://cdn.test/720.m3u8", kind: "hls", label: "HLS", quality: "720p" }),
    createStream({ url: "https://cdn.test/1080.mp4", kind: "mp4", label: "MP4", quality: "1080p" }),
    createStream({ url: "https://cdn.test/1080.m3u8", kind: "hls", label: "HLS", quality: "1080p" }),
  ]);
  assert.equal(sorted[0]?.kind, "mp4");
  assert.equal(sorted[0]?.isDefault, true);
  assert.equal(sorted[1]?.quality, "1080p");
  assert.equal(sorted.every((s) => (s.kind === "embed" ? !s.isDefault : true)), true);

  // 4. HTML parser CSS selectors
  const doc = html.parse(
    '<div id="list"><article class="card"><a href="/film/1" data-id="99"> Matrix </a></article></div>',
  );
  const link = doc.selectOne("#list .card > a[data-id='99']");
  assert.ok(link);
  assert.equal(link.text(), " Matrix ");
  assert.equal(link.text().trim(), "Matrix");
  assert.equal(link.attr("href"), "/film/1");

  // 5. Crypto & EPG roundtrip
  const enc = crypto.aesEncrypt(
    "anthology-vessel",
    "1234567890123456",
    "6543210987654321",
    "cbc",
  );
  assert.equal(
    crypto.aesDecrypt(enc, "1234567890123456", "6543210987654321", "cbc"),
    "anthology-vessel",
  );
  assert.equal(channelLangLabel("tr"), "Türkçe");

  // 6. Vixolity subtitle parsing (order-independent attributes) & unpacker
  const subs = parseVixolitySubtitles(
    '#EXT-X-MEDIA:TYPE=SUBTITLES,URI="https://ha.vixolity.com/tr.vtt",NAME="Türkçe",LANGUAGE="tur"\n#EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="eng",NAME="English",URI="https://ha.vixolity.com/en.vtt"',
  );
  assert.equal(subs.length, 2);
  assert.equal(subs[0]?.lang, "tur");
  assert.equal(subs[1]?.label, "English");

  const unpacked = unpack(
    "eval(function(p,a,c,k,e,d){return p}('0 1=\"2\";',3,3,'var|x|ok'.split('|'),0,{}))",
  );
  assert.equal(unpacked, 'var x="ok";');

  // 7. evalWithEnv sandbox
  const val = await evalWithEnv<string>(
    'var host = location.hostname; var ua = navigator.userAgent; return host + "|" + ua.slice(0, 7);',
    { url: "https://closeload.com/embed/abc", userAgent: "VesselBot/1.0" },
  );
  assert.equal(val, "closeload.com|VesselB");

  // 8. Toggle settings, route parser, candidate matcher, sport keys & exact TMDB map
  setActivePluginContext(
    {
      schemaVersion: 1,
      id: "toggle-test",
      name: "Toggle Test",
      version: "1.0.0",
      entry: "index.ts",
      capabilities: ["vod"],
      domains: ["example.com"],
      settingsSchema: [
        { key: "enableA", label: "A", type: "toggle", default: true },
        { key: "enableB", label: "B", type: "toggle", default: false },
      ],
    },
    { enableA: true, enableB: false, enableC: "false", enableD: "1" },
  );
  assert.equal(await readToggleSetting("enableA", false), true);
  assert.equal(await readToggleSetting("enableB", true), false);
  assert.equal(await readToggleSetting("enableC", true), false);
  assert.equal(await readToggleSetting("enableD", false), true);
  assert.equal(await readToggleSetting("enableUnset", false), false);
  assert.equal(SEICODE_TMDB_MAP["127532"], "solo-leveling");

  assert.deepEqual(parseRouteId("movie::tt0133093"), {
    isTmdb: true,
    mediaType: "movie",
    id: "tt0133093",
    season: 1,
    episode: 1,
  });
  assert.deepEqual(parseRouteId("series::tt0903747:2:4"), {
    isTmdb: true,
    mediaType: "series",
    id: "tt0903747",
    season: 2,
    episode: 4,
  });
  assert.deepEqual(parseRouteId("anime::5114:1:12"), {
    isTmdb: true,
    mediaType: "series",
    id: "5114",
    season: 1,
    episode: 12,
  });
  assert.deepEqual(parseRouteId("tmdb:1396:3:7"), {
    isTmdb: true,
    mediaType: "series",
    id: "1396",
    season: 3,
    episode: 7,
  });

  assert.equal(
    pickBestCandidate([{ title: "Completely Unrelated Film", year: 2020 }], "The Matrix", undefined, 1999),
    null,
  );
  assert.equal(
    pickBestCandidate(
      [
        { title: "The Matrix", year: 2021 },
        { title: "The Matrix", year: 1999 },
      ],
      "The Matrix",
      undefined,
      1999,
    )?.year,
    1999,
  );

  assert.equal(extractCanonicalSportKey("TV 8.5"), "tv85");
  assert.equal(extractCanonicalSportKey("tvnet"), "tvnet");
  assert.equal(extractCanonicalSportKey("beIN Sports 1"), "beinsports1");
  assert.equal(extractCanonicalSportKey("beinsportsmax2.tr"), "beinsportsmax2");

  const sampleM3u = [
    "#EXTINF:-1 tvg-id=\"ATV.tr\" tvg-name=\"ATV\" group-title=\"Ulusal\" tvg-backup2=\"https://b2.example/atv.m3u8\" tvg-src=\"HD|https://s1.example/atv.m3u8\",ATV",
    "https://main.example/atv.m3u8",
    "#EXTINF:-1 tvg-id=\"TV8.tr\" tvg-name=\"TV8\" group-title=\"Ulusal\",TV8",
    "https://main.example/tv8.m3u8",
  ].join("\n");
  const parsedM3u = parseLiveM3uText(sampleM3u);
  assert.equal(parsedM3u[0]?.urls.includes("https://b2.example/atv.m3u8"), true);
  assert.equal(parsedM3u[0]?.namedSources.length, 1);
  assert.equal(findChannelByNativeId(parsedM3u, "atv.tr")?.id, "atv");
  assert.equal(findChannelByNativeId(parsedM3u, "live:tv8")?.id, "tv8");

  // 9. Persistent storage config cache avoids remote HTTP fetch when fresh
  clearConfigCache();
  await storage.set("__anthology_remote_cfg_v1", {
    at: Date.now(),
    data: { urls: { movies: { sinemacx: { base: "https://cached.example" } } } },
  });
  assert.equal(
    await configString("urls.movies.sinemacx.base", "https://fallback.example"),
    "https://cached.example",
  );
  clearConfigCache();

  // 10. Pure-TS AES-256-GCM & Bysezo FileMoon payload decryption
  const gcmKey = nodeCrypto.randomBytes(32);
  const gcmIv = nodeCrypto.randomBytes(12);
  const sampleJson = JSON.stringify({
    sources: [{ label: "1080p", url: "https://cdn.byse.test/hls2/master.m3u8" }],
  });
  const cipher = nodeCrypto.createCipheriv("aes-256-gcm", gcmKey, gcmIv);
  const encrypted = Buffer.concat([cipher.update(sampleJson, "utf8"), cipher.final(), cipher.getAuthTag()]);
  assert.equal(decryptAes256Gcm(gcmKey, gcmIv, encrypted), sampleJson);
  const keyParts = Array.from({ length: 30 }, () => nodeCrypto.randomBytes(16).toString("base64url"));
  keyParts[4] = gcmKey.subarray(0, 16).toString("base64url");
  keyParts[25] = gcmKey.subarray(16, 32).toString("base64url");
  const decodedPayload = decryptBysePayload({
    algorithm: "AES-256-GCM",
    iv: gcmIv.toString("base64url"),
    payload: encrypted.toString("base64url"),
    key_parts: keyParts,
    version: "5",
  });
  assert.equal(decodedPayload?.sources?.[0]?.url, "https://cdn.byse.test/hls2/master.m3u8");

  // 11. Mocked HTTP regression suite for TMDB anime filter, multi-season detail, YabanciDizi, and DDizi
  const origFetch = globalThis.fetch;
  const mockJsonResponse = (data: unknown): Response =>
    new Response(JSON.stringify(data), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const mockHtmlResponse = (body: string): Response =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });

  try {
    setActivePluginContext({
      schemaVersion: 1,
      id: "tmdb-unit-test",
      name: "TMDB Test",
      version: "1.0.0",
      entry: "index.ts",
      capabilities: ["vod", "search"],
      domains: ["api.themoviedb.org"],
    });

    globalThis.fetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/search/tv")) {
        return mockJsonResponse({
          page: 1,
          total_pages: 1,
          results: [
            {
              id: 34587,
              name: "Kurtlar Vadisi",
              original_language: "tr",
              origin_country: ["TR"],
              genre_ids: [10759, 18, 80],
              first_air_date: "2003-01-15",
            },
            {
              id: 46260,
              name: "Naruto",
              original_language: "ja",
              origin_country: ["JP"],
              genre_ids: [16, 10759],
              first_air_date: "2002-10-03",
            },
          ],
        });
      }
      if (url.includes("/tv/46260/season/1")) {
        return mockJsonResponse({
          episodes: [{ season_number: 1, episode_number: 1, name: "Enter Naruto" }],
        });
      }
      if (url.includes("/tv/46260/season/2")) {
        return mockJsonResponse({
          episodes: [{ season_number: 2, episode_number: 1, name: "Season 2 Premiere" }],
        });
      }
      if (url.includes("/tv/46260")) {
        return mockJsonResponse({
          id: 46260,
          name: "Naruto",
          original_name: "NARUTO -ナルト-",
          original_language: "ja",
          origin_country: ["JP"],
          genres: [{ id: 16, name: "Animation" }],
          seasons: [
            { season_number: 0, name: "Specials", episode_count: 5 },
            { season_number: 1, name: "1. Sezon", episode_count: 1 },
            { season_number: 2, name: "2. Sezon", episode_count: 1 },
          ],
        });
      }
      throw new Error(`Unexpected mocked TMDB URL: ${url}`);
    }) as typeof fetch;

    const animeSearch = await tmdbSearch({
      idPrefix: "anizm",
      query: "Kurtlar Vadisi",
      mediaType: "series",
      isAnime: true,
      page: 1,
    });
    assert.equal(animeSearch.items.length, 1);
    assert.equal(animeSearch.items[0]?.title, "Naruto");

    const narutoDetail = await tmdbBuildMediaDetail({
      nativeId: "anthology-plus:anime:46260",
      preferType: "series",
      isAnime: true,
      streamIdBuilder: (identity, s, e) => `anthology-plus:series:${identity.tmdbId}:${s}:${e}`,
    });
    assert.ok(narutoDetail);
    assert.equal(narutoDetail.seasons?.length, 2);
    assert.equal(narutoDetail.episodes?.length, 2);
    assert.deepEqual(
      narutoDetail.episodes?.map((ep) => ep.season),
      [1, 2],
    );

    // 12. YabanciDizi poster variants + wildcard vidmoly subdomain
    const ydManifest = JSON.parse(
      nodeFs.readFileSync(
        nodePath.resolve(import.meta.dirname, "..", "plugins/yabancidizi/manifest.json"),
        "utf8",
      ),
    ) as PluginManifest;
    setActivePluginContext(ydManifest);
    clearConfigCache();

    globalThis.fetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("ww547.vidmoly.to")) {
        return mockHtmlResponse("<html><body>ok</body></html>");
      }
      if (url.startsWith("https://yabancidizi.news")) {
        return mockHtmlResponse(`
          <html><body>
            <div class="poster-long">
              <a href="/dizi/dizi-bir">
                <img data-lazy="/uploads/series/dizi-bir" alt="Dizi Bir" />
                <h2>Dizi Bir</h2>
              </a>
            </div>
            <div class="poster-long" style="background-image:url('https://image.tmdb.org/t/p/w500/abc.jpg')">
              <a href="/dizi/dizi-iki">
                <h2>Dizi İki</h2>
              </a>
            </div>
            <div class="poster-long" data-bg="//yabancidizi.news/uploads/series/dizi-uc.webp">
              <a href="/dizi/dizi-uc">
                <h2>Dizi Üç</h2>
              </a>
            </div>
          </body></html>
        `);
      }
      throw new Error(`Unexpected mocked YabanciDizi URL: ${url}`);
    }) as typeof fetch;

    const vidmolyProbe = await http.get("https://ww547.vidmoly.to/embed-abc.html");
    assert.equal(vidmolyProbe.status, 200);

    const { default: ydPlugin } = await import("../plugins/yabancidizi/index.ts");
    const ydFeed = await ydPlugin.getHomeFeed?.();
    const ydItems = ydFeed?.sections[0]?.items ?? [];
    assert.equal(ydItems.length, 3);
    assert.equal(ydItems[0]?.poster, "https://yabancidizi.news/uploads/series/dizi-bir");
    assert.equal(ydItems[1]?.poster, "https://image.tmdb.org/t/p/w500/abc.jpg");
    assert.equal(ydItems[2]?.poster, "https://yabancidizi.news/uploads/series/dizi-uc.webp");

    // 13. DDizi query-filtered search & ep -> parent series multi-page upgrade
    const ddiziManifest = JSON.parse(
      nodeFs.readFileSync(
        nodePath.resolve(import.meta.dirname, "..", "plugins/ddizi/manifest.json"),
        "utf8",
      ),
    ) as PluginManifest;
    setActivePluginContext(ddiziManifest);
    clearConfigCache();

    globalThis.fetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/arama/")) {
        return mockHtmlResponse(`
          <html><body>
            <ul class="diziler-listesi">
              <li><a href="https://www.ddizi.tel/diziler/99/test-dizisi-son-bolum-izle">Test Dizisi</a></li>
              <li><a href="https://www.ddizi.tel/diziler/88/alakasiz-show-son-bolum-izle">Alakasız Show</a></li>
            </ul>
            <div class="dizi-boxpost">
              <a href="https://www.ddizi.tel/izle/100/test-dizisi-2-bolum-izle.htm">
                <img src="/diziresimleri/test-dizisi.jpg" />
                Test Dizisi 2.Bölüm
              </a>
            </div>
          </body></html>
        `);
      }
      if (url.includes("/izle/100/test-dizisi-2-bolum-izle.htm")) {
        return mockHtmlResponse(`
          <html><body>
            <h2><a class="active" href="https://www.ddizi.tel/diziler/99/test-dizisi-son-bolum-izle">Test Dizisi Dizi Sayfası</a></h2>
          </body></html>
        `);
      }
      if (url.endsWith("/diziler/99/test-dizisi-son-bolum-izle")) {
        return mockHtmlResponse(`
          <html><body>
            <h1>Test Dizisi</h1>
            <div class="dizi-boxpost-cat">
              <a href="https://www.ddizi.tel/izle/100/test-dizisi-2-bolum-izle.htm">
                <img src="/diziresimleri/test-dizisi.jpg" />
                Test Dizisi 2.Bölüm
              </a>
            </div>
            <div class="pagination">
              <a href="https://www.ddizi.tel/diziler/99/test-dizisi-son-bolum-izle/sayfa-1">2</a>
            </div>
          </body></html>
        `);
      }
      if (url.endsWith("/sayfa-1")) {
        return mockHtmlResponse(`
          <html><body>
            <div class="dizi-boxpost-cat">
              <a href="https://www.ddizi.tel/izle/99/test-dizisi-1-bolum-izle.htm">
                <img src="/diziresimleri/test-dizisi.jpg" />
                Test Dizisi 1.Bölüm
              </a>
            </div>
          </body></html>
        `);
      }
      throw new Error(`Unexpected mocked DDizi URL: ${url}`);
    }) as typeof fetch;

    const { default: ddiziPlugin } = await import("../plugins/ddizi/index.ts");
    const ddiziSearch = await ddiziPlugin.search?.("Test Dizisi", {}, 1);
    assert.equal(ddiziSearch?.items.length, 1);
    assert.equal(ddiziSearch?.items[0]?.title, "Test Dizisi");

    const ddiziDet = await ddiziPlugin.getDetails?.(
      "ep:https://www.ddizi.tel/izle/100/test-dizisi-2-bolum-izle.htm",
    );
    assert.equal(ddiziDet?.episodes?.length, 2);
    assert.deepEqual(
      ddiziDet?.episodes?.map((ep) => ep.episode),
      [1, 2],
    );

    // 14. CloseLoad tracks JSON + Pilavyer brace-balanced JSON + turkce-altyazi gunzip CP1254
    setActivePluginContext({
      schemaVersion: 1,
      id: "extractor-unit-test",
      name: "Extractor Test",
      version: "1.0.0",
      entry: "index.ts",
      capabilities: ["vod"],
      domains: ["closeload.com", "play.pilavyer.test"],
    });
    globalThis.fetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("closeload.com/embed")) {
        return mockHtmlResponse(`
          <html><body>
          <script>var cl_src = "https://cdn.closeload.com/v/master.m3u8";</script>
          <script>
            var config = {
              sources: [{ file: cl_src }],
              tracks: [{"kind":"captions","file":"https://cdn.closeload.com/s/[tr].vtt","label":"Türkçe [TR]"}]
            };
          </script></body></html>
        `);
      }
      if (url.includes("play.pilavyer.test/embed")) {
        return mockHtmlResponse(`<script src="/assets/js/s.php?s=abc123"></script>`);
      }
      if (url.includes("play.pilavyer.test/assets/js/s.php")) {
        return mockHtmlResponse(
          `window.__PLAYER__ = {"stream":"https://cdn.pilavyer.test/master.m3u8","title":"Test {Brace}; Inside","subs":[{"sid":"tr","label":"Türkçe [TR]","src":"https://cdn.pilavyer.test/sub.vtt","lang":"tr"}]};`,
        );
      }
      throw new Error(`Unexpected mocked extractor URL: ${url}`);
    }) as typeof fetch;

    const clRes = await extractCloseLoad(
      "https://closeload.com/embed/abc",
      "https://www.hdfilmcehennemi.land/",
      "Test Film Altyazı",
    );
    assert.equal(clRes.streams.length, 1);
    assert.equal(clRes.subtitles.length, 1);
    assert.equal(clRes.subtitles[0]?.source.kind, "url");

    const pvRes = await extractPilavyer({
      playerUrl: "https://play.pilavyer.test/embed/abc",
      referer: "https://www.filmmodu.one/",
      sourceLabel: "FilmModu",
    });
    assert.equal(pvRes.streams.length, 1);
    assert.equal(pvRes.subtitles.length, 1);

    const subManifest = JSON.parse(
      nodeFs.readFileSync(
        nodePath.resolve(import.meta.dirname, "..", "plugins/turkce-altyazi/manifest.json"),
        "utf8",
      ),
    ) as PluginManifest;
    setActivePluginContext(subManifest);
    const cp1254Text = "1\n00:00:01,000 --> 00:00:03,000\nGüneşli ağaç çığlık ğüşöçıİ\n";
    const cp1254Map: Record<string, number> = {
      "ğ": 0xf0,
      "Ğ": 0xd0,
      "ü": 0xfc,
      "Ü": 0xdc,
      "ş": 0xfe,
      "Ş": 0xde,
      "ö": 0xf6,
      "Ö": 0xd6,
      "ç": 0xe7,
      "Ç": 0xc7,
      "ı": 0xfd,
      "İ": 0xdd,
    };
    const cp1254Bytes = Buffer.from(
      Array.from(cp1254Text, (ch) => cp1254Map[ch] ?? ch.charCodeAt(0)),
    );
    const gzPayload = gzipSync(cp1254Bytes);

    globalThis.fetch = (async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("https://rest.opensubtitles.org/")) {
        return mockJsonResponse([
          {
            IDSubtitleFile: "999",
            SubFileName: "The.Matrix.1999.TR.srt",
            SubDownloadLink: "https://dl.opensubtitles.org/tr/999.gz",
            SubEncoding: "CP1254",
            SubFormat: "srt",
            SubLanguageID: "tur",
          },
        ]);
      }
      if (url.startsWith("https://opensubtitles-v3.strem.io/")) {
        return mockJsonResponse({ subtitles: [] });
      }
      if (url === "https://dl.opensubtitles.org/tr/999.gz") {
        return new Response(gzPayload, {
          status: 200,
          headers: { "content-type": "application/x-gzip" },
        });
      }
      throw new Error(`Unexpected mocked subtitle URL: ${url}`);
    }) as typeof fetch;

    const { default: subPlugin } = await import("../plugins/turkce-altyazi/index.ts");
    const subItems = await subPlugin.searchSubtitles?.({
      mediaType: "movie",
      title: "The Matrix",
      externalIds: { imdb: "tt0133093" },
      preferredLanguages: ["tr"],
    });
    assert.equal(subItems?.length, 1);
    const resolvedSub = await subPlugin.resolveSubtitle?.(subItems![0]!.id);
    assert.equal(resolvedSub?.source.kind, "inline_content");
    if (resolvedSub?.source.kind === "inline_content") {
      assert.ok(resolvedSub.source.content.includes("ğüşöçıİ"));
    }
  } finally {
    globalThis.fetch = origFetch;
    clearConfigCache();
  }

  console.log("All offline unit assertions passed.");
}

await runTests();
