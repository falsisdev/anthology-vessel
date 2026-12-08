import { definePlugin, html } from "vessel";
import type {
  Episode,
  HomeFeed,
  HomeSection,
  MediaDetail,
  MediaSummary,
  SearchPage,
  StreamCandidate,
} from "vessel";
import { configString } from "./shared/core/config.ts";
import {
  buildHeaders,
  fetchJson,
  fetchText,
  postForm,
  rethrowIfDomainBlocked,
} from "./shared/core/http.ts";
import {
  dedupeMediaSummaries,
  finalizeStreams,
  parseRouteId,
} from "./shared/core/plugin-helpers.ts";
import { createStream, inferStreamKind } from "./shared/core/quality.ts";
import {
  absoluteUrl,
  decodeHtmlEntities,
  extractYear,
  slugify,
  titleSimilarity,
  ultraClean,
} from "./shared/core/text.ts";
import {
  resolveTmdbIdentity,
  tmdbGet,
  tmdbGetSeasonEpisodes,
  tmdbPoster,
} from "./shared/core/tmdb.ts";
import { searchOfficialYouTubeEpisode } from "./shared/extractors/youtube.ts";

interface NetworkBases {
  now: string;
  show: string;
  kanald: string;
  atv: string;
  star: string;
  tv2: string;
}

async function getNetworkBases(): Promise<NetworkBases> {
  const [now, show, kanald, atv, star, tv2] = await Promise.all([
    configString("urls.series.anthology_diziler.now", "https://www.nowtv.com.tr"),
    configString("urls.series.anthology_diziler.show", "https://www.showtv.com.tr"),
    configString("urls.series.anthology_diziler.kanald", "https://www.kanald.com.tr"),
    configString("urls.series.anthology_diziler.atv", "https://www.atv.com.tr"),
    configString("urls.series.anthology_diziler.star", "https://www.startv.com.tr"),
    configString("urls.series.anthology_diziler.tv2", "https://www.tv2.com.tr"),
  ]);
  const normKanalD = kanald.replace(/\/+$/, "").replace("://kanald.com.tr", "://www.kanald.com.tr");
  return {
    now: now.replace(/\/+$/, ""),
    show: show.replace(/\/+$/, ""),
    kanald: normKanalD,
    atv: atv.replace(/\/+$/, ""),
    star: star.replace(/\/+$/, ""),
    tv2: tv2.replace(/\/+$/, ""),
  };
}

const JUNK_SLUGS = new Set([
  "gizlilik-politikasi",
  "dizi-izle",
  "program-izle",
  "now-haber",
  "yayin-akisi",
  "uygulama",
  "kurumsal",
  "canli-yayin",
  "iletisim",
  "duyurular",
  "hakkimizda",
  "kullanim-kosullari",
  "kvkk",
  "cerez-politikasi",
  "site-haritasi",
  "reklam",
  "canli-tv",
  "arsiv",
  "hesabim",
  "diziler",
  "programlar",
  "haberler",
  "fragmanlar",
  "tum-bolumler",
  "basvurular",
  "foto-galeri",
  "sinemalar",
  "eski-diziler",
  "yeni-diziler",
  "yerli-diziler",
]);

function titleFromSlug(slug: string): string {
  return slug
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function isJunkShowTitle(raw: string): boolean {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 2) return true;
  return /^(?:t[üu]m\s+b[öo]l[üu]mler|b[öo]l[üu]mler|sayfa\s+bulunamad[ıi]|ortak\s+yay[ıi]n|ar[şs][iİı]v|diziler|dizi\s*[iİı]zle|fragmanlar|programlar|yay[ıi]n\s*ak[ıi][şs][ıi]|tv2|teve2|kanal\s*d|show\s*tv|star\s*tv|now\s*tv|atv|undefined|null)$/i.test(
    cleaned,
  );
}

function toTurkishTitleCase(raw: string): string {
  const hasLower = /[a-zçğıöşü]/.test(raw);
  if (hasLower) return raw;
  return raw
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

function cleanShowHeading(raw: string, fallbackSlug: string): string {
  let cleaned = decodeHtmlEntities(raw)
    .replace(/\s+/g, " ")
    .replace(/^(?:NOW\s*\|\s*Dizi\s*İzle\s*[-–|:]\s*|B[öo]l[üu]mler\s*[-–|:]\s*|Yeni\s*[–-]\s*)/i, "")
    .replace(/\s*(?:\|\s*(?:Star\s*TV|NOW|Show\s*TV|Kanal\s*D|atv|tv2|teve2)|[-–]\s*(?:Show\s*TV|Kanal\s*D(?:\s+ile\s+Dizi\s+[İI]zle)?|Star\s*TV|tv2|teve2|atv)).*$/i, "")
    .replace(/\s+(?:B[öo]l[üu]mleri|D[İI]Z[İI]S[İI]|[İI]zle)\s*$/i, "")
    .replace(/\s*(?:\.\.\.|…)+\s*$/g, "")
    .trim();
  if (!cleaned || isJunkShowTitle(cleaned)) {
    return titleFromSlug(fallbackSlug);
  }
  return toTurkishTitleCase(cleaned);
}

function extractShowTitleFromDoc(
  doc: ReturnType<typeof html.parse>,
  fallbackSlug: string,
): string {
  const candidates = [
    doc.selectOne("h1.program-title, .program-title h1, .program-title")?.text() ?? "",
    doc.selectOne("h1")?.text() ?? "",
    doc.selectOne('meta[property="og:title"]')?.attr("content") ?? "",
    doc.selectOne("title")?.text() ?? "",
  ];
  for (const cand of candidates) {
    const cleaned = decodeHtmlEntities(cand)
      .replace(/\s+/g, " ")
      .replace(/^(?:NOW\s*\|\s*Dizi\s*İzle\s*[-–|:]\s*|B[öo]l[üu]mler\s*[-–|:]\s*|Yeni\s*[–-]\s*)/i, "")
      .replace(/\s*(?:\|\s*(?:Star\s*TV|NOW|Show\s*TV|Kanal\s*D|atv|tv2|teve2)|[-–]\s*(?:Show\s*TV|Kanal\s*D(?:\s+ile\s+Dizi\s+[İI]zle)?|Star\s*TV|tv2|teve2|atv)).*$/i, "")
      .replace(/\s+(?:B[öo]l[üu]mleri|D[İI]Z[İI]S[İI]|[İI]zle)\s*$/i, "")
      .replace(/\s*(?:\.\.\.|…)+\s*$/g, "")
      .trim();
    if (cleaned && !isJunkShowTitle(cleaned)) {
      return toTurkishTitleCase(cleaned);
    }
  }
  return titleFromSlug(fallbackSlug);
}

interface TmdbTvSearchItem {
  id: number;
  name?: string;
  original_name?: string;
  first_air_date?: string;
  poster_path?: string | null;
  origin_country?: string[];
  original_language?: string;
}

async function searchTurkishTvOnTmdb(query: string): Promise<TmdbTvSearchItem | null> {
  const q = query.trim();
  if (!q || isJunkShowTitle(q)) return null;
  const res = await tmdbGet<{ results?: TmdbTvSearchItem[] }>("/search/tv", {
    query: q,
    language: "tr-TR",
    page: 1,
  });
  const list = res?.results ?? [];
  if (list.length === 0) return null;

  let best: TmdbTvSearchItem | null = null;
  let bestScore = -1;
  for (const item of list) {
    const candTitle = item.name ?? item.original_name ?? "";
    if (!candTitle) continue;
    const sim = Math.max(
      titleSimilarity(q, candTitle),
      titleSimilarity(q, item.original_name ?? ""),
    );
    const isTr =
      item.original_language === "tr" ||
      (item.origin_country ?? []).some((c) => c.toUpperCase() === "TR");
    if (!isTr && sim < 0.72) continue;
    const score = sim + (isTr ? 0.35 : 0) + (item.poster_path ? 0.05 : 0);
    if (score > bestScore && sim >= 0.45) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

async function enrichNetworkDetailWithTmdb(
  nativeId: string,
  rawTitle: string,
  slug: string,
  networkFallbackPoster: string | undefined,
  episodes: Episode[],
): Promise<MediaDetail> {
  const cleanTitle = cleanShowHeading(rawTitle, slug);
  const slugTitle = titleFromSlug(slug);

  let hit = await searchTurkishTvOnTmdb(cleanTitle);
  if (!hit && slugTitle && ultraClean(slugTitle) !== ultraClean(cleanTitle)) {
    hit = await searchTurkishTvOnTmdb(slugTitle);
  }
  const identity = hit
    ? await resolveTmdbIdentity(`series:${hit.id}`, "series").catch((err) => {
        rethrowIfDomainBlocked(err);
        return null;
      })
    : null;

  if (!identity) {
    return {
      nativeId,
      type: "series",
      title: cleanTitle,
      poster: networkFallbackPoster,
      backdrop: networkFallbackPoster,
      episodes,
    };
  }

  const seasonNumbers = Array.from(
    new Set(episodes.map((ep) => ep.season).filter((s) => s > 0)),
  ).slice(0, 8);
  const tmdbEpMap = new Map<string, Episode>();
  if (seasonNumbers.length > 0) {
    const seasonResults = await Promise.all(
      seasonNumbers.map((sNum) =>
        tmdbGetSeasonEpisodes(identity.tmdbId, sNum, (s, e) => `${s}:${e}`).catch((err) => {
          rethrowIfDomainBlocked(err);
          return [];
        }),
      ),
    );
    for (const list of seasonResults) {
      for (const epMeta of list) {
        tmdbEpMap.set(`${epMeta.season}:${epMeta.episode}`, epMeta);
      }
    }
  }

  const enrichedEpisodes: Episode[] = episodes.map((ep) => {
    const meta = tmdbEpMap.get(`${ep.season}:${ep.episode}`);
    if (!meta) return ep;
    const hasCustomName =
      meta.title &&
      !/^\d+\.\s*b[öo]l[üu]m$/i.test(meta.title) &&
      !/^episode\s+\d+$/i.test(meta.title);
    return {
      ...ep,
      title: hasCustomName ? `${ep.episode}. Bölüm • ${meta.title}` : ep.title,
      overview: meta.overview ?? ep.overview,
      thumbnail: meta.thumbnail ?? ep.thumbnail,
      airDate: meta.airDate ?? ep.airDate,
    };
  });

  const poster = identity.poster ?? networkFallbackPoster;
  const backdrop = identity.backdrop ?? identity.poster ?? networkFallbackPoster;

  const seasonCounts = new Map<number, number>();
  for (const ep of enrichedEpisodes) {
    seasonCounts.set(ep.season, (seasonCounts.get(ep.season) ?? 0) + 1);
  }
  const actualSeasons = Array.from(seasonCounts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([sNum, count]) => {
      const tmdbSeason = identity.seasons.find((x) => x.season === sNum);
      return {
        id: String(sNum),
        season: sNum,
        title: tmdbSeason?.title || `${sNum}. Sezon`,
        episodeCount: count,
      };
    });

  return {
    nativeId,
    type: "series",
    title: identity.title || cleanTitle,
    originalTitle: identity.originalTitle,
    year: identity.year,
    synopsis: identity.synopsis,
    poster,
    backdrop,
    genres: identity.genres.length > 0 ? identity.genres : ["Yerli Dizi"],
    rating: identity.rating,
    trailerUrl: identity.trailerUrl,
    externalIds: {
      tmdb: identity.tmdbId,
      imdb: identity.imdbId,
      tvdb: identity.tvdbId,
    },
    seasons: actualSeasons.length > 0 ? actualSeasons : undefined,
    episodes: enrichedEpisodes,
  };
}

/* ==================== STREAM RESOLVERS ==================== */

async function resolveNowEpisode(
  nowBase: string,
  slug: string,
  ep: number,
): Promise<StreamCandidate[]> {
  const rawHtml = await fetchText(`${nowBase}/${slug}/bolum/${ep}`, {
    timeoutMs: 10_000,
    headers: buildHeaders(`${nowBase}/`),
  });
  const vid = rawHtml
    ? /video_id["']?\s*[:=]\s*["']?(\d+)/i.exec(rawHtml)?.[1]
    : null;
  if (!vid) return [];

  const res = await postForm(
    `${nowBase}/ajax/stream`,
    { video_id: vid },
    {
      timeoutMs: 10_000,
      headers: {
        Referer: `${nowBase}/`,
        Origin: nowBase,
        "X-Requested-With": "XMLHttpRequest",
      },
    },
  );
  if (!res || res.status >= 400) return [];
  try {
    const j = res.json<{ code?: number; video_url?: string }>();
    if (j.code !== 200 || !j.video_url) return [];
    return [
      createStream({
        url: j.video_url,
        kind: "hls",
        quality: "1080p",
        label: `NOW TV • ${titleFromSlug(slug)} • ${ep}. Bölüm (1080p HLS)`,
        language: "tr",
        headers: buildHeaders(`${nowBase}/`),
      }),
    ];
  } catch {
    return [];
  }
}

async function resolveShowEpisode(
  showBase: string,
  slugOrKey: string,
  season: number,
  episode: number,
  directPath?: string,
): Promise<StreamCandidate[]> {
  const cleanSlug = slugOrKey.split("/")[0] ?? slugOrKey;
  let targetHref = directPath ?? "";
  if (!targetHref) {
    const urlsToTry = [
      `${showBase}/dizi/tanitim/${slugOrKey}`,
      ...(slugOrKey !== cleanSlug ? [`${showBase}/dizi/tanitim/${cleanSlug}`] : []),
      `${showBase}/kanal/dizi/tum_bolumler/${cleanSlug}`,
    ];
    for (const listingUrl of urlsToTry) {
      const listing = await fetchText(listingUrl, {
        timeoutMs: 10_000,
        headers: buildHeaders(`${showBase}/`),
      });
      if (!listing) continue;
      const doc = html.parse(listing);
      for (const a of doc.select('a[href*="/dizi/tum_bolumler/"]')) {
        const href = a.attr("href");
        if (!href) continue;
        const m = /-sezon-(\d+)-bolum-(\d+)-izle/i.exec(href) ?? /-(\d+)-bolum-izle/i.exec(href);
        if (m) {
          const epS = m[2] ? Number(m[1]) : 1;
          const epE = m[2] ? Number(m[2]) : Number(m[1]);
          if (epE === episode && (!m[2] || epS === season)) {
            targetHref = href;
            break;
          }
        }
      }
      if (targetHref) break;
    }
  }
  if (!targetHref) return [];

  const epHtml = await fetchText(absoluteUrl(showBase, targetHref), {
    timeoutMs: 10_000,
    headers: buildHeaders(`${showBase}/`),
  });
  if (!epHtml) return [];

  const hopeRaw = html.parse(epHtml).selectOne("[data-hope-video]")?.attr("data-hope-video");
  let m3u8 = "";
  if (hopeRaw) {
    try {
      const j = JSON.parse(decodeHtmlEntities(hopeRaw)) as {
        media?: { m3u8?: Array<string | { src?: string }> };
      };
      const first = j.media?.m3u8?.[0];
      m3u8 = typeof first === "string" ? first : first?.src ?? "";
    } catch {
      m3u8 = "";
    }
  }
  if (!m3u8) {
    m3u8 =
      /https:\/\/vmcdn\.ciner\.com\.tr\/[^"'\s\\]+\.m3u8[^"'\s\\]*/i.exec(epHtml)?.[0] ?? "";
  }
  if (!m3u8) return [];

  return [
    createStream({
      url: m3u8,
      kind: "hls",
      quality: "1080p",
      label: `Show TV • ${episode}. Bölüm (1080p HLS)`,
      language: "tr",
      headers: buildHeaders(`${showBase}/`),
    }),
  ];
}

async function resolveKanalDEpisode(
  kanaldBase: string,
  slug: string,
  episode: number,
): Promise<StreamCandidate[]> {
  for (const url of [
    `${kanaldBase}/${slug}/bolumler/${slug}-${episode}-bolum`,
    `${kanaldBase}/${slug}/bolumler/${episode}-bolum`,
  ]) {
    const rawHtml = await fetchText(url, {
      timeoutMs: 8_000,
      headers: buildHeaders(`${kanaldBase}/`),
    });
    if (!rawHtml) continue;
    const m = /https?:\/\/kanaldvod\.duhnet\.tv\/[^"'\s\\]+\.smil\/playlist\.m3u8[^"'\s\\]*/i.exec(
      rawHtml,
    );
    if (m?.[0]) {
      return [
        createStream({
          url: m[0],
          kind: "hls",
          quality: "1080p",
          label: `Kanal D • ${episode}. Bölüm (1080p HLS)`,
          language: "tr",
          headers: buildHeaders(`${kanaldBase}/`),
        }),
      ];
    }
  }
  return [];
}

async function resolveStarEpisode(
  starBase: string,
  slug: string,
  episode: number,
): Promise<StreamCandidate[]> {
  let rid: string | null = null;
  for (const url of [
    `${starBase}/dizi/${slug}/bolumler/${episode}-bolum`,
    `${starBase}/dizi/${slug}/bolumler/${episode}-bolum-final`,
    `${starBase}/${slug}/${episode}-bolum-izle`,
  ]) {
    const rawHtml = await fetchText(url, {
      timeoutMs: 8_000,
      headers: buildHeaders(`${starBase}/`),
    });
    if (!rawHtml) continue;
    rid =
      /referenceId["']?\s*[:=]\s*["']?([a-f0-9]{24})/i.exec(rawHtml)?.[1] ??
      /\b([a-f0-9]{24})\b/.exec(rawHtml)?.[1] ??
      null;
    if (rid) break;
  }
  if (!rid) return [];

  const reference = `StarTv_${rid}`;
  const dyg = await fetchJson<{ data?: { flavors?: Record<string, string> } }>(
    `https://dygvideo.dygdigital.com/api/video_info?akamai=true&PublisherId=1&ReferenceId=${encodeURIComponent(reference)}&SecretKey=NtvApiSecret2014*`,
    { timeoutMs: 10_000 },
  );
  const flavors = dyg?.data?.flavors;
  if (!flavors) return [];

  const out: StreamCandidate[] = [];
  if (typeof flavors["hls"] === "string" && flavors["hls"]) {
    out.push(
      createStream({
        url: flavors["hls"],
        kind: "hls",
        quality: "1080p",
        label: `Star TV • ${episode}. Bölüm [HLS]`,
        language: "tr",
        headers: buildHeaders(`${starBase}/`),
      }),
    );
  }
  for (const val of Object.values(flavors)) {
    if (typeof val === "string" && /\.mp4(?:\?|$)/i.test(val)) {
      out.push(
        createStream({
          url: val,
          kind: "mp4",
          quality: "1080p",
          label: `Star TV • ${episode}. Bölüm [MP4]`,
          language: "tr",
          headers: buildHeaders(`${starBase}/`),
        }),
      );
    }
  }
  return out;
}

async function resolveAtvEpisode(
  atvBase: string,
  slug: string,
  episode: number,
): Promise<StreamCandidate[]> {
  const rawHtml = await fetchText(`${atvBase}/${slug}/${episode}-bolum/izle`, {
    timeoutMs: 8_000,
    headers: buildHeaders(`${atvBase}/`),
  });
  const vid = rawHtml
    ? /name="videoId"\s+value="([^"]+)"/.exec(rawHtml)?.[1] ??
      /videoId["']?\s*[:=]\s*["']?([a-f0-9-]{6,})/i.exec(rawHtml)?.[1]
    : null;
  if (!vid) return [];

  const gv = await fetchJson<{ video?: { VideoUrl?: string } }>(
    `https://videojs.tmgrup.com.tr/getvideo/0fe2a405-8afa-4238-b429-e5f96aec3a5c/${vid}`,
    { timeoutMs: 8_000, headers: buildHeaders(`${atvBase}/`) },
  );
  const videoUrl = gv?.video?.VideoUrl;
  if (!videoUrl?.startsWith("http")) return [];

  const kind = inferStreamKind(videoUrl, "hls");
  return [
    createStream({
      url: videoUrl,
      kind,
      quality: "1080p",
      label: `ATV • ${episode}. Bölüm (1080p)`,
      language: "tr",
      headers: buildHeaders(`${atvBase}/`),
    }),
  ];
}

async function resolveTv2Episode(
  tv2Base: string,
  slug: string,
  episode: number,
): Promise<StreamCandidate[]> {
  for (const prefix of ["diziler/arsiv", "diziler/guncel", "programlar/arsiv", "programlar/guncel"]) {
    const listHtml = await fetchText(`${tv2Base}/${prefix}/${slug}/bolumler`, {
      timeoutMs: 8_000,
      headers: buildHeaders(`${tv2Base}/`),
    });
    if (!listHtml) continue;
    const epPath = listHtml.match(
      new RegExp(`/diziler/(?:arsiv|guncel)/${slug}/bolumler/${slug}-${episode}-bolum`, "i"),
    )?.[0] ?? listHtml.match(
      new RegExp(`/${prefix}/${slug}/bolumler/${slug}-${episode}-bolum`, "i"),
    )?.[0];
    if (!epPath) continue;

    const epHtml = await fetchText(`${tv2Base}${epPath}`, {
      timeoutMs: 8_000,
      headers: buildHeaders(`${tv2Base}/`),
    });
    const cid = epHtml ? /data-id\s*=\s*"([a-zA-Z0-9]{20,})"/.exec(epHtml)?.[1] : null;
    if (!cid) continue;

    const media = await fetchJson<{
      Status?: string;
      Media?: { Link?: { SecurePath?: string; DefaultServiceUrl?: string } };
    }>(`${tv2Base}/action/media/${cid}`, {
      timeoutMs: 8_000,
      headers: buildHeaders(`${tv2Base}/`),
    });
    const secure = media?.Media?.Link?.SecurePath;
    if (media?.Status !== "Success" || !secure) continue;
    const defaultSvc = (media.Media?.Link?.DefaultServiceUrl ?? "https://tv2vod.duhnet.tv").replace(/\/+$/, "");
    const full = secure.startsWith("http")
      ? secure
      : secure.startsWith("//")
        ? `https:${secure}`
        : `${defaultSvc}/${secure.replace(/^\/+/, "")}`;
    return [
      createStream({
        url: full,
        kind: "hls",
        quality: "1080p",
        label: `TV2 • ${episode}. Bölüm (1080p HLS)`,
        language: "tr",
        headers: buildHeaders(`${tv2Base}/`),
      }),
    ];
  }
  return [];
}

/* ==================== NETWORK CATALOG FETCHERS ==================== */

async function fetchNowHomeShows(nowBase: string): Promise<MediaSummary[]> {
  const rawHtml =
    (await fetchText(`${nowBase}/dizi-izle`, {
      timeoutMs: 10_000,
      headers: buildHeaders(`${nowBase}/`),
    })) ??
    (await fetchText(`${nowBase}/`, {
      timeoutMs: 10_000,
      headers: buildHeaders(`${nowBase}/`),
    }));
  if (!rawHtml) return [];
  const doc = html.parse(rawHtml);
  const bySlug = new Map<string, MediaSummary>();

  for (const a of doc.select(`a[href^="${nowBase}/"]`)) {
    const href = a.attr("href") ?? "";
    const rel = href.slice(nowBase.length + 1);
    if (!rel || rel.includes("haber") || rel.includes("spor") || rel.includes("hava")) continue;
    const slug = rel.split("/")[0]?.split("?")[0]?.trim() ?? "";
    if (!slug || /^\d/.test(slug) || JUNK_SLUGS.has(slug.toLowerCase())) continue;
    const img = a.selectOne("img");
    const explicitTitle = decodeHtmlEntities(
      a.selectOne(".program-name strong, .program-name, h2, h3, .title")?.text() || "",
    )
      .replace(/\s+/g, " ")
      .trim();
    const altTitle = decodeHtmlEntities(img?.attr("alt") || "").replace(/\s+/g, " ").trim();
    const isShortCaption = explicitTitle.length >= 2 && explicitTitle.length <= 50;
    const rawTitle = isShortCaption
      ? explicitTitle
      : altTitle && altTitle.length <= 45 && !/[?!.]$/.test(altTitle)
        ? altTitle
        : titleFromSlug(slug);
    if (!rawTitle || rawTitle.length < 2 || /^ar[sş][iİı]v$/i.test(rawTitle)) continue;

    const rawPoster = img?.attr("data-src") || img?.attr("data-original") || img?.attr("src");
    const poster =
      rawPoster && !rawPoster.startsWith("data:")
        ? absoluteUrl(nowBase, rawPoster)
        : undefined;

    const prev = bySlug.get(slug);
    if (!prev) {
      if (!poster) continue;
      bySlug.set(slug, {
        nativeId: `now:${slug}`,
        type: "series",
        title: rawTitle,
        poster,
      });
    } else {
      if (!prev.poster && poster) prev.poster = poster;
      if (isShortCaption && explicitTitle.length < prev.title.length) {
        prev.title = explicitTitle;
      }
    }
  }
  const withPoster = Array.from(bySlug.values()).filter((x) => Boolean(x.poster));
  return dedupeMediaSummaries(withPoster.length > 0 ? withPoster : Array.from(bySlug.values())).slice(0, 36);
}

async function fetchShowHomeShows(showBase: string): Promise<MediaSummary[]> {
  const rawHtml = await fetchText(`${showBase}/diziler`, {
    timeoutMs: 9_000,
    headers: buildHeaders(`${showBase}/`),
  });
  if (!rawHtml) return [];
  const doc = html.parse(rawHtml);
  const bySlug = new Map<string, MediaSummary>();
  for (const a of doc.select('a[href*="/dizi/tanitim/"]')) {
    const href = a.attr("href") ?? "";
    const m = /\/dizi\/tanitim\/([a-z0-9-]+)(?:\/(\d+))?/i.exec(href);
    const slug = m?.[1]?.trim() ?? "";
    const showId = m?.[2]?.trim() ?? "";
    if (!slug || JUNK_SLUGS.has(slug)) continue;
    const key = showId ? `${slug}/${showId}` : slug;
    const img = a.selectOne("img") ?? a.parent()?.selectOne("img");
    const rawCardTitle = a.attr("title") || img?.attr("alt") || a.text() || titleFromSlug(slug);
    const title = cleanShowHeading(rawCardTitle, slug);
    if (!title || title.length < 2) continue;
    const rawPoster = img?.attr("data-src") || img?.attr("src");
    const poster = rawPoster && !rawPoster.startsWith("data:") ? absoluteUrl(showBase, rawPoster) : undefined;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { nativeId: `show:${key}`, type: "series", title, poster });
    } else if (!bySlug.get(slug)!.poster && poster) {
      bySlug.get(slug)!.poster = poster;
    }
  }
  return Array.from(bySlug.values()).slice(0, 36);
}

async function fetchKanalDHomeShows(kanaldBase: string): Promise<MediaSummary[]> {
  const rawHtml = await fetchText(`${kanaldBase}/diziler`, {
    timeoutMs: 9_000,
    headers: buildHeaders(`${kanaldBase}/`),
  });
  if (!rawHtml) return [];
  const doc = html.parse(rawHtml);
  const bySlug = new Map<string, MediaSummary>();
  for (const a of doc.select('a[href^="/"]')) {
    const href = a.attr("href") ?? "";
    const m = /^\/([a-z0-9-]+)\/?$/.exec(href);
    const slug = m?.[1] ?? "";
    if (!slug || JUNK_SLUGS.has(slug) || slug.includes("yayin") || slug.includes("haber")) continue;
    const img = a.selectOne("img");
    if (!img) continue;
    const title = cleanShowHeading(
      img.attr("alt") || a.attr("title") || a.text() || titleFromSlug(slug),
      slug,
    );
    if (!title || title.length < 2) continue;
    const rawPoster = img.attr("data-src") || img.attr("src");
    const poster = rawPoster && !rawPoster.startsWith("data:") ? absoluteUrl(kanaldBase, rawPoster) : undefined;
    if (!bySlug.has(slug) && poster) {
      bySlug.set(slug, { nativeId: `kanald:${slug}`, type: "series", title, poster });
    }
  }
  return Array.from(bySlug.values()).slice(0, 36);
}

async function fetchStarHomeShows(starBase: string): Promise<MediaSummary[]> {
  const rawHtml = await fetchText(`${starBase}/dizi`, {
    timeoutMs: 9_000,
    headers: buildHeaders(`${starBase}/`),
  });
  if (!rawHtml) return [];
  const doc = html.parse(rawHtml);
  const bySlug = new Map<string, MediaSummary>();
  for (const a of doc.select('a[href^="/dizi/"]')) {
    const href = a.attr("href") ?? "";
    const m = /^\/dizi\/([a-z0-9-]+)\/?$/.exec(href);
    const slug = m?.[1] ?? "";
    if (!slug || JUNK_SLUGS.has(slug)) continue;
    const img = a.selectOne("img") ?? a.parent()?.selectOne("img");
    const title = cleanShowHeading(
      a.attr("title") || img?.attr("alt") || a.text() || titleFromSlug(slug),
      slug,
    );
    if (!title || title.length < 2) continue;
    const rawPoster = img?.attr("data-src") || img?.attr("src");
    const poster = rawPoster && !rawPoster.startsWith("data:") ? absoluteUrl(starBase, rawPoster) : undefined;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { nativeId: `star:${slug}`, type: "series", title, poster });
    } else if (!bySlug.get(slug)!.poster && poster) {
      bySlug.get(slug)!.poster = poster;
    }
  }
  return Array.from(bySlug.values()).slice(0, 36);
}

async function fetchAtvHomeShows(atvBase: string): Promise<MediaSummary[]> {
  const rawHtml = await fetchText(`${atvBase}/diziler`, {
    timeoutMs: 9_000,
    headers: buildHeaders(`${atvBase}/`),
  });
  if (!rawHtml) return [];
  const doc = html.parse(rawHtml);
  const bySlug = new Map<string, MediaSummary>();
  for (const a of doc.select('a[href^="/"]')) {
    const href = a.attr("href") ?? "";
    const m = /^\/([a-z0-9-]+)\/?$/.exec(href);
    const slug = m?.[1] ?? "";
    if (!slug || JUNK_SLUGS.has(slug) || slug.includes("haber") || slug.includes("program")) continue;
    const img = a.selectOne("img") ?? a.parent()?.selectOne("img");
    if (!img) continue;
    const title = cleanShowHeading(
      img.attr("alt") || a.attr("title") || a.text() || titleFromSlug(slug),
      slug,
    );
    if (!title || title.length < 2) continue;
    const rawPoster = img.attr("data-src") || img.attr("src");
    const poster = rawPoster && !rawPoster.startsWith("data:") ? absoluteUrl(atvBase, rawPoster) : undefined;
    if (!bySlug.has(slug) && poster) {
      bySlug.set(slug, { nativeId: `atv:${slug}`, type: "series", title, poster });
    }
  }
  return Array.from(bySlug.values()).slice(0, 36);
}

async function fetchTv2HomeShows(tv2Base: string): Promise<MediaSummary[]> {
  const rawHtml = await fetchText(`${tv2Base}/diziler/arsiv`, {
    timeoutMs: 9_000,
    headers: buildHeaders(`${tv2Base}/`),
  });
  if (!rawHtml) return [];
  const doc = html.parse(rawHtml);
  const bySlug = new Map<string, MediaSummary>();
  for (const a of doc.select('a[href*="/diziler/"]')) {
    const href = a.attr("href") ?? "";
    const m = /\/diziler\/(?:arsiv|guncel)\/([a-z0-9-]+)\/?$/i.exec(href);
    const slug = m?.[1] ?? "";
    if (!slug || JUNK_SLUGS.has(slug)) continue;
    const img = a.selectOne("img") ?? a.parent()?.selectOne("img");
    const title = cleanShowHeading(
      a.attr("title") || img?.attr("alt") || a.text() || titleFromSlug(slug),
      slug,
    );
    if (!title || title.length < 2) continue;
    const rawPoster = img?.attr("data-src") || img?.attr("src");
    const poster = rawPoster && !rawPoster.startsWith("data:") ? absoluteUrl(tv2Base, rawPoster) : undefined;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { nativeId: `tv2:${slug}`, type: "series", title, poster });
    }
  }
  return Array.from(bySlug.values()).slice(0, 36);
}

async function fetchAllNetworkShows(bases: NetworkBases): Promise<{
  now: MediaSummary[];
  show: MediaSummary[];
  kanald: MediaSummary[];
  star: MediaSummary[];
  atv: MediaSummary[];
  tv2: MediaSummary[];
}> {
  const safeFetch = (p: Promise<MediaSummary[]>): Promise<MediaSummary[]> =>
    p.catch((err) => {
      rethrowIfDomainBlocked(err);
      return [];
    });
  const [now, show, kanald, star, atv, tv2] = await Promise.all([
    safeFetch(fetchNowHomeShows(bases.now)),
    safeFetch(fetchShowHomeShows(bases.show)),
    safeFetch(fetchKanalDHomeShows(bases.kanald)),
    safeFetch(fetchStarHomeShows(bases.star)),
    safeFetch(fetchAtvHomeShows(bases.atv)),
    safeFetch(fetchTv2HomeShows(bases.tv2)),
  ]);
  return { now, show, kanald, star, atv, tv2 };
}

function buildSequentialEpisodes(
  prefix: string,
  slug: string,
  maxEpisode: number,
  explicitEpisodes: Map<string, Episode> = new Map(),
): Episode[] {
  const out: Episode[] = Array.from(explicitEpisodes.values());
  const coveredS1 = new Set(out.filter((x) => x.season === 1).map((x) => x.episode));
  const count = Math.max(maxEpisode, 1);
  for (let ep = 1; ep <= count; ep++) {
    if (!coveredS1.has(ep)) {
      out.push({
        streamId: `${prefix}:${slug}:1:${ep}`,
        season: 1,
        episode: ep,
        title: `${ep}. Bölüm`,
      });
    }
  }
  out.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return out;
}

export default definePlugin({
  async getHomeFeed(): Promise<HomeFeed> {
    try {
      const bases = await getNetworkBases();
      const all = await fetchAllNetworkShows(bases);
      const sections: HomeSection[] = [
        { id: "now-tv", title: "NOW TV • Yerli Diziler", layout: "poster" as const, items: all.now },
        { id: "show-tv", title: "Show TV • Yerli Diziler", layout: "poster" as const, items: all.show },
        { id: "kanal-d", title: "Kanal D • Yerli Diziler", layout: "poster" as const, items: all.kanald },
        { id: "star-tv", title: "Star TV • Yerli Diziler", layout: "poster" as const, items: all.star },
        { id: "atv", title: "ATV • Yerli Diziler", layout: "poster" as const, items: all.atv },
        { id: "tv2", title: "teve2 • Dizi Arşivi", layout: "poster" as const, items: all.tv2 },
      ].filter((s) => s.items.length > 0);
      return { sections };
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { sections: [] };
    }
  },

  async search(query, _filters, page): Promise<SearchPage> {
    try {
      if (page > 1 || !query.trim()) return { items: [], hasMore: false };
      const bases = await getNetworkBases();
      const all = await fetchAllNetworkShows(bases);
      const qClean = ultraClean(query);
      if (!qClean) return { items: [], hasMore: false };

      const combined = [
        ...all.now,
        ...all.show,
        ...all.kanald,
        ...all.star,
        ...all.atv,
        ...all.tv2,
      ];
      const matched = dedupeMediaSummaries(
        combined.filter((s) => ultraClean(s.title).includes(qClean)),
      );
      const enriched = await Promise.all(
        matched.slice(0, 12).map(async (item) => {
          const hit = await searchTurkishTvOnTmdb(item.title).catch((err) => {
            rethrowIfDomainBlocked(err);
            return null;
          });
          if (!hit) return item;
          return {
            ...item,
            title: hit.name || item.title,
            year: extractYear(hit.first_air_date) ?? item.year,
            poster: tmdbPoster(hit.poster_path) ?? item.poster,
          };
        }),
      );
      return { items: [...enriched, ...matched.slice(12)], hasMore: false };
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { items: [], hasMore: false };
    }
  },

  async getDetails(nativeId): Promise<MediaDetail> {
    const bases = await getNetworkBases();
    const colonIdx = nativeId.indexOf(":");
    const net = colonIdx !== -1 ? nativeId.slice(0, colonIdx) : "now";
    const slug = colonIdx !== -1 ? nativeId.slice(colonIdx + 1) : nativeId;

    if (net === "now") {
      const showHtml = await fetchText(`${bases.now}/${slug}`, {
        headers: buildHeaders(`${bases.now}/`),
      });
      if (!showHtml) throw new Error(`NOW TV dizisi açılamadı: ${slug}`);
      const doc = html.parse(showHtml);
      const title = extractShowTitleFromDoc(doc, slug);
      const poster = doc.selectOne('meta[property="og:image"]')?.attr("content") ?? undefined;
      let maxEp = 0;
      for (const a of doc.select(`a[href*="/${slug}/bolum/"]`)) {
        const m = /\/bolum\/(\d+)/.exec(a.attr("href") ?? "");
        if (m?.[1]) maxEp = Math.max(maxEp, Number.parseInt(m[1], 10));
      }
      const episodes = buildSequentialEpisodes("now", slug, maxEp || 10);
      return enrichNetworkDetailWithTmdb(nativeId, title, slug, poster, episodes);
    }

    if (net === "show") {
      const cleanSlug = slug.split("/")[0] ?? slug;
      const showHtml =
        (await fetchText(`${bases.show}/dizi/tanitim/${slug}`, {
          headers: buildHeaders(`${bases.show}/`),
        })) ??
        (slug !== cleanSlug
          ? await fetchText(`${bases.show}/dizi/tanitim/${cleanSlug}`, {
              headers: buildHeaders(`${bases.show}/`),
            })
          : null);
      if (!showHtml) throw new Error(`Show TV dizisi açılamadı: ${slug}`);
      const doc = html.parse(showHtml);
      const title = extractShowTitleFromDoc(doc, cleanSlug);
      const poster = doc.selectOne('meta[property="og:image"]')?.attr("content") ?? undefined;
      const explicit = new Map<string, Episode>();
      let maxS1Ep = 0;
      for (const a of doc.select('a[href*="/dizi/tum_bolumler/"]')) {
        const href = a.attr("href") ?? "";
        const m = /-sezon-(\d+)-bolum-(\d+)-izle/i.exec(href) ?? /-(\d+)-bolum-izle/i.exec(href);
        if (!m) continue;
        const s = m[2] ? Number.parseInt(m[1]!, 10) : 1;
        const e = m[2] ? Number.parseInt(m[2]!, 10) : Number.parseInt(m[1]!, 10);
        if (s === 1) maxS1Ep = Math.max(maxS1Ep, e);
        const key = `${s}:${e}`;
        if (!explicit.has(key)) {
          explicit.set(key, {
            streamId: `show:${cleanSlug}:${s}:${e}:${encodeURIComponent(href)}`,
            season: s,
            episode: e,
            title: `${s}. Sezon ${e}. Bölüm`,
          });
        }
      }
      const episodes = buildSequentialEpisodes("show", slug, maxS1Ep || 1, explicit);
      return enrichNetworkDetailWithTmdb(nativeId, title, cleanSlug, poster, episodes);
    }

    if (net === "kanald") {
      const [episodesHtml, mainHtml] = await Promise.all([
        fetchText(`${bases.kanald}/${slug}/bolumler`, {
          headers: buildHeaders(`${bases.kanald}/`),
        }),
        fetchText(`${bases.kanald}/${slug}`, {
          headers: buildHeaders(`${bases.kanald}/`),
        }),
      ]);
      const primaryHtml = episodesHtml ?? mainHtml;
      if (!primaryHtml) throw new Error(`Kanal D dizisi açılamadı: ${slug}`);
      const epDoc = html.parse(primaryHtml);
      const mainDoc = mainHtml ? html.parse(mainHtml) : epDoc;
      const title = extractShowTitleFromDoc(mainDoc, slug);
      const poster =
        mainDoc.selectOne('meta[property="og:image"]')?.attr("content") ??
        epDoc.selectOne('meta[property="og:image"]')?.attr("content") ??
        undefined;
      let maxEp = 0;
      for (const a of epDoc.select('a[href*="/bolumler/"]')) {
        const m = /-(\d+)-bolum/i.exec(a.attr("href") ?? "");
        if (m?.[1]) maxEp = Math.max(maxEp, Number.parseInt(m[1], 10));
      }
      const episodes = buildSequentialEpisodes("kanald", slug, maxEp || 1);
      return enrichNetworkDetailWithTmdb(nativeId, title, slug, poster, episodes);
    }

    if (net === "star") {
      const showHtml = await fetchText(`${bases.star}/dizi/${slug}/bolumler`, {
        headers: buildHeaders(`${bases.star}/`),
      });
      if (!showHtml) throw new Error(`Star TV dizisi açılamadı: ${slug}`);
      const doc = html.parse(showHtml);
      const title = extractShowTitleFromDoc(doc, slug);
      const poster = doc.selectOne('meta[property="og:image"]')?.attr("content") ?? undefined;
      let maxEp = 0;
      for (const a of doc.select('a[href*="/bolumler/"]')) {
        const m = /\/(\d+)-bolum/i.exec(a.attr("href") ?? "");
        if (m?.[1]) maxEp = Math.max(maxEp, Number.parseInt(m[1], 10));
      }
      const episodes = buildSequentialEpisodes("star", slug, maxEp || 1);
      return enrichNetworkDetailWithTmdb(nativeId, title, slug, poster, episodes);
    }

    if (net === "atv") {
      const showHtml = await fetchText(`${bases.atv}/${slug}/bolumler`, {
        headers: buildHeaders(`${bases.atv}/`),
      });
      if (!showHtml) throw new Error(`ATV dizisi açılamadı: ${slug}`);
      const doc = html.parse(showHtml);
      const title = extractShowTitleFromDoc(doc, slug);
      const poster = doc.selectOne('meta[property="og:image"]')?.attr("content") ?? undefined;
      let maxEp = 0;
      for (const a of doc.select(`a[href*="/${slug}/"][href*="-bolum"]`)) {
        const m = /\/(\d+)-bolum/i.exec(a.attr("href") ?? "");
        if (m?.[1]) maxEp = Math.max(maxEp, Number.parseInt(m[1], 10));
      }
      const episodes = buildSequentialEpisodes("atv", slug, maxEp || 1);
      return enrichNetworkDetailWithTmdb(nativeId, title, slug, poster, episodes);
    }

    if (net === "tv2") {
      const showHtml =
        (await fetchText(`${bases.tv2}/diziler/arsiv/${slug}/bolumler`, {
          headers: buildHeaders(`${bases.tv2}/`),
        })) ??
        (await fetchText(`${bases.tv2}/diziler/guncel/${slug}/bolumler`, {
          headers: buildHeaders(`${bases.tv2}/`),
        }));
      if (!showHtml) throw new Error(`teve2 dizisi açılamadı: ${slug}`);
      const doc = html.parse(showHtml);
      const title = extractShowTitleFromDoc(doc, slug);
      const poster = doc.selectOne('meta[property="og:image"]')?.attr("content") ?? undefined;
      let maxEp = 0;
      for (const a of doc.select('a[href*="-bolum"]')) {
        const m = /-(\d+)-bolum/i.exec(a.attr("href") ?? "");
        if (m?.[1]) maxEp = Math.max(maxEp, Number.parseInt(m[1], 10));
      }
      const episodes = buildSequentialEpisodes("tv2", slug, maxEp || 1);
      return enrichNetworkDetailWithTmdb(nativeId, title, slug, poster, episodes);
    }

    throw new Error(`Bilinmeyen kanal ön eki: ${nativeId}`);
  },

  async getStreams(streamId) {
    try {
      const bases = await getNetworkBases();
      const parts = streamId.split(":");
      const head = parts[0] ?? "";

      if (head === "now" && parts[1]) {
        const ep = Number.parseInt(parts[3] ?? parts[2] ?? "1", 10) || 1;
        const streams = await resolveNowEpisode(bases.now, parts[1], ep);
        if (streams.length === 0) {
          streams.push(
            ...(await searchOfficialYouTubeEpisode(titleFromSlug(parts[1]), ep, "NOW TV / Resmi YouTube")),
          );
        }
        return finalizeStreams(streams);
      }
      if (head === "show" && parts[1]) {
        const s = Number.parseInt(parts[2] ?? "1", 10) || 1;
        const ep = Number.parseInt(parts[3] ?? "1", 10) || 1;
        const directPath = parts[4] ? decodeURIComponent(parts[4]) : undefined;
        const streams = await resolveShowEpisode(bases.show, parts[1], s, ep, directPath);
        if (streams.length === 0) {
          const cleanShow = parts[1].split("/")[0] ?? parts[1];
          const showMeta = (await fetchShowHomeShows(bases.show)).find((x) =>
            x.nativeId.startsWith(`show:${cleanShow}`),
          );
          streams.push(
            ...(await searchOfficialYouTubeEpisode(
              showMeta?.title || titleFromSlug(cleanShow),
              ep,
              "Show TV / Resmi YouTube",
            )),
          );
        }
        return finalizeStreams(streams);
      }
      if (head === "kanald" && parts[1]) {
        const ep = Number.parseInt(parts[3] ?? parts[2] ?? "1", 10) || 1;
        const streams = await resolveKanalDEpisode(bases.kanald, parts[1], ep);
        if (streams.length === 0) {
          streams.push(
            ...(await searchOfficialYouTubeEpisode(titleFromSlug(parts[1]), ep, "Kanal D / Resmi YouTube")),
          );
        }
        return finalizeStreams(streams);
      }
      if (head === "star" && parts[1]) {
        const ep = Number.parseInt(parts[3] ?? parts[2] ?? "1", 10) || 1;
        const streams = await resolveStarEpisode(bases.star, parts[1], ep);
        if (streams.length === 0) {
          streams.push(
            ...(await searchOfficialYouTubeEpisode(titleFromSlug(parts[1]), ep, "Star TV / Resmi YouTube")),
          );
        }
        return finalizeStreams(streams);
      }
      if (head === "atv" && parts[1]) {
        const ep = Number.parseInt(parts[3] ?? parts[2] ?? "1", 10) || 1;
        const streams = await resolveAtvEpisode(bases.atv, parts[1], ep);
        if (streams.length === 0) {
          streams.push(
            ...(await searchOfficialYouTubeEpisode(titleFromSlug(parts[1]), ep, "ATV / Resmi YouTube")),
          );
        }
        return finalizeStreams(streams);
      }
      if (head === "tv2" && parts[1]) {
        const ep = Number.parseInt(parts[3] ?? parts[2] ?? "1", 10) || 1;
        return finalizeStreams(await resolveTv2Episode(bases.tv2, parts[1], ep));
      }

      const route = parseRouteId(streamId);
      const identity = await resolveTmdbIdentity(route.id, "series");
      if (!identity) return { streams: [] };
      // Only match Turkish TV series on national networks; never guess YouTube for foreign shows.
      if (identity.originalLanguage && identity.originalLanguage !== "tr") {
        return { streams: [] };
      }

      const slug = slugify(identity.title);
      if (!slug) return { streams: [] };

      const settled = await Promise.all([
        resolveNowEpisode(bases.now, slug, route.episode),
        resolveShowEpisode(bases.show, slug, route.season, route.episode),
        resolveKanalDEpisode(bases.kanald, slug, route.episode),
        resolveStarEpisode(bases.star, slug, route.episode),
        resolveAtvEpisode(bases.atv, slug, route.episode),
        resolveTv2Episode(bases.tv2, slug, route.episode),
      ]);
      const all = settled.flat();
      if (all.length === 0) {
        all.push(
          ...(await searchOfficialYouTubeEpisode(
            identity.title,
            route.episode,
            "Resmi YouTube",
          )),
        );
      }
      return finalizeStreams(all);
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { streams: [] };
    }
  },
});
