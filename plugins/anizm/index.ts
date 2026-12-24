import { definePlugin, html, unpack } from "vessel";
import type {
  Episode,
  HomeFeed,
  MediaDetail,
  MediaSummary,
  SearchPage,
  SeasonSummary,
  StreamCandidate,
} from "vessel";
import { resolveBaseUrl } from "./shared/core/config.ts";
import { buildHeaders, fetchJson, fetchText, rethrowIfDomainBlocked } from "./shared/core/http.ts";
import { finalizeStreams, parseRouteId, pickBestCandidate } from "./shared/core/plugin-helpers.ts";
import {
  absoluteUrl,
  decodeHtmlEntities,
  parseSeasonEpisode,
} from "./shared/core/text.ts";
import { resolveTmdbIdentity, tmdbBuildMediaDetail, tmdbSearch } from "./shared/core/tmdb.ts";
import {
  collectAnimeSearchTitles,
  discoverPopularAnime,
  resolveDiziWatchAnimeFallback,
} from "./shared/core/anime-helpers.ts";
import { extractAnizmPlayer, extractByEmbedUrl } from "./shared/extractors/video-hosts.ts";

const DEFAULT_BASE = "https://cdn.anizm.net";

interface AnizmV3SearchItem {
  title?: string;
  slug?: string;
  url?: string;
  poster?: string;
}

interface AnizmV2SearchResponse {
  data?: Array<{
    info_slug?: string;
    info_title?: string;
    info_titleenglish?: string;
    info_poster?: string;
  }>;
}

async function searchAnizmNative(query: string, base: string): Promise<MediaSummary[]> {
  const ajaxHeaders = {
    ...buildHeaders(`${base}/`),
    "X-Requested-With": "XMLHttpRequest",
    Accept: "application/json, text/plain, */*",
  };

  const v3Raw = await fetchJson<AnizmV3SearchItem[] | { results?: AnizmV3SearchItem[] }>(
    `${base}/arama-onerileri?q=${encodeURIComponent(query)}`,
    { timeoutMs: 3_500, headers: ajaxHeaders },
  );
  const v3 = Array.isArray(v3Raw) ? v3Raw : (v3Raw?.results ?? []);
  if (v3.length > 0) {
    return v3
      .map<MediaSummary | null>((it) => {
        const slug = it.slug || it.url?.replace(/^https?:\/\/[^/]+\//, "").replace(/\/+$/, "");
        if (!slug) return null;
        return {
          nativeId: `anime:${slug}`,
          type: "series",
          isAnime: true,
          title: decodeHtmlEntities(it.title || slug).trim(),
          poster: it.poster
            ? it.poster.startsWith("http")
              ? it.poster
              : `https://cdn.anizm.net/storage/pcovers/${it.poster}`
            : undefined,
        };
      })
      .filter((x): x is MediaSummary => x !== null);
  }

  const v2 = await fetchJson<AnizmV2SearchResponse>(
    `${base}/searchAnime?query=${encodeURIComponent(query)}&page=1`,
    { timeoutMs: 3_500, headers: ajaxHeaders },
  );
  return (v2?.data ?? [])
    .filter((it) => Boolean(it.info_slug))
    .map<MediaSummary>((it) => ({
      nativeId: `anime:${it.info_slug!}`,
      type: "series",
      isAnime: true,
      title: decodeHtmlEntities(it.info_title || it.info_titleenglish || it.info_slug!).trim(),
      poster: it.info_poster
        ? it.info_poster.startsWith("http")
          ? it.info_poster
          : `https://cdn.anizm.net/storage/pcovers/${it.info_poster}`
        : undefined,
    }));
}

async function resolveAnizmPlayerPage(vidUrl: string, base: string): Promise<StreamCandidate[]> {
  let playerHtml: string | null = null;
  if (vidUrl.includes("/bolum/")) {
    const j = await fetchJson<{ url?: string }>(vidUrl, {
      timeoutMs: 6_000,
      headers: { ...buildHeaders(`${base}/`), "X-Requested-With": "XMLHttpRequest" },
    });
    if (j?.url) {
      playerHtml = await fetchText(j.url, { timeoutMs: 7_000, headers: buildHeaders(`${base}/`) });
    }
  }
  if (!playerHtml) {
    const vidId = /\/video\/(\d+)/.exec(vidUrl)?.[1];
    if (vidId) {
      playerHtml = await fetchText(`${base}/player/${vidId}`, {
        timeoutMs: 7_000,
        headers: buildHeaders(`${base}/`),
      });
    }
  }
  if (!playerHtml) return [];

  const tasks: Array<Promise<StreamCandidate[]>> = [];
  const evals = Array.from(
    playerHtml.matchAll(/eval\(function\(p,a,c,k,e,d\)[\s\S]*?<\/script>/gi),
  );
  for (const m of evals) {
    let unpacked = "";
    try {
      unpacked = unpack(m[0].replace(/<\/script>$/i, "").trim());
    } catch {
      continue;
    }
    const fp = /FirePlayer\(["']([^"']+)["']/.exec(unpacked);
    if (fp?.[1]) {
      tasks.push(
        extractAnizmPlayer(fp[1], {
          sourceLabel: "Anizm",
          audioType: "sub",
          language: "ja",
          referer: `${base}/`,
        }),
      );
      break;
    }
  }

  const embedUrls = new Set<string>();
  const metaRefresh = /http-equiv=["']refresh["'][^>]*content=["'][^"']*url=['"]?([^'">\s]+)['"]?/i.exec(
    playerHtml,
  );
  if (metaRefresh?.[1]) {
    embedUrls.add(metaRefresh[1].trim());
  }
  for (const m of playerHtml.matchAll(
    /(?:src|data-src|href)=["']([^"']*(?:vidmoly\.|anizmplayer\.|ok\.ru\/videoembed|video\.sibnet\.ru|mail\.ru\/video|dailymotion\.com|mp4upload\.com|yourupload\.com|sendvid\.com)[^"']+)["']/gi,
  )) {
    if (m[1]) embedUrls.add(m[1].trim());
  }
  for (const embedUrl of embedUrls) {
    tasks.push(
      extractByEmbedUrl(embedUrl, {
        sourceLabel: "Anizm",
        audioType: "sub",
        language: "ja",
        referer: `${base}/`,
      }),
    );
  }
  if (tasks.length === 0) return [];
  const resolved = await Promise.all(tasks);
  return resolved.flat();
}

export default definePlugin({
  async getHomeFeed(): Promise<HomeFeed> {
    try {
      const base = await resolveBaseUrl("urls.anime.anizm.base", DEFAULT_BASE, "mirrorUrl");
      const rawHtml = await fetchText(`${base}/`, {
        timeoutMs: 3_500,
        headers: buildHeaders(`${base}/`),
      });

      const items: MediaSummary[] = [];
      const seen = new Set<string>();
      if (rawHtml) {
        const doc = html.parse(rawHtml);
        for (const art of doc.select("article.v3-series-card, article.v3-episode-card")) {
          const a = art.selectOne("a[href]");
          const href = a?.attr("href");
          if (!href) continue;
          const full = absoluteUrl(base, href);
          const slug = full
            .replace(/^https?:\/\/[^/]+\//, "")
            .replace(/-\d+-bolum(?:-(?:final|izle|fragman))*$/i, "")
            .replace(/\/+$/, "");
          if (!slug || seen.has(slug)) continue;
          seen.add(slug);
          const slugTitle = slug
            .replace(/-/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase());
          const img = art.selectOne("img");
          const rawTitle =
            art.selectOne(".v3-card-copy h3, h3, h2")?.text() ||
            img?.attr("alt") ||
            slugTitle;
          const title = decodeHtmlEntities(rawTitle.replace(/<[^>]*>/g, " "))
            .replace(/\s+(?:posteri|izle)$/i, "")
            .replace(/\s+/g, " ")
            .trim();
          const artHtml = art.html();
          const fallbackPoster =
            /data-v3-deferred-src=["']([^"']+)["']/i.exec(artHtml)?.[1] ??
            /src=["'](https?:\/\/[^"']+\/storage\/pcovers\/[^"']+)["']/i.exec(artHtml)?.[1];
          const poster =
            img?.attr("data-v3-deferred-src") ||
            img?.attr("data-src") ||
            img?.attr("src") ||
            fallbackPoster;
          items.push({
            nativeId: `anime:${slug}`,
            type: "series",
            isAnime: true,
            title: title || slugTitle,
            poster:
              poster && !poster.startsWith("data:")
                ? absoluteUrl(base, poster)
                : undefined,
          });
          if (items.length >= 30) break;
        }
      }

      if (items.length === 0) {
        items.push(...(await discoverPopularAnime("anizm")));
      }

      return {
        sections:
          items.length > 0
            ? [{ id: "anime", title: "Popüler Animeler", layout: "poster", items }]
            : [],
      };
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { sections: [] };
    }
  },

  async search(query, _filters, page): Promise<SearchPage> {
    try {
      if (!query.trim()) return { items: [], hasMore: false };
      const base = await resolveBaseUrl("urls.anime.anizm.base", DEFAULT_BASE, "mirrorUrl");
      if (page === 1) {
        const nativeHits = await searchAnizmNative(query.trim(), base);
        if (nativeHits.length > 0) return { items: nativeHits, hasMore: false };
      }

      return tmdbSearch({
        idPrefix: "anizm",
        query: query.trim(),
        mediaType: "series",
        isAnime: true,
        page,
      });
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { items: [], hasMore: false };
    }
  },

  async getDetails(nativeId): Promise<MediaDetail> {
    if (nativeId.startsWith("anizm:series:") || nativeId.startsWith("anizm:movie:")) {
      const det = await tmdbBuildMediaDetail({
        nativeId,
        preferType: "series",
        isAnime: true,
        streamIdBuilder: (identity, s, e) => `tmdb:${identity.tmdbId}:${s}:${e}`,
      });
      if (det) return det;
    }

    const base = await resolveBaseUrl("urls.anime.anizm.base", DEFAULT_BASE, "mirrorUrl");
    const slug = nativeId.replace(/^anime:/, "");
    const rawHtml =
      (await fetchText(`${base}/${slug}`, {
        timeoutMs: 8_000,
        headers: buildHeaders(`${base}/`),
      })) ??
      (await fetchText(`${base}/anime/${slug}`, {
        timeoutMs: 8_000,
        headers: buildHeaders(`${base}/`),
      }));
    if (!rawHtml) throw new Error(`Anizm anime açılamadı: ${slug}`);

    const doc = html.parse(rawHtml);
    const title = decodeHtmlEntities(
      doc.selectOne(".animeTitle, h1")?.text() || slug,
    )
      .replace(/\s+izle$/i, "")
      .trim();
    const posterImg = doc.selectOne(".v3-poster-frame img, .anime-poster img, img[src*='pcovers']");
    const rawImg =
      doc.selectOne('meta[property="og:image"]')?.attr("content") ??
      posterImg?.attr("data-v3-deferred-src") ??
      posterImg?.attr("data-src") ??
      posterImg?.attr("src");
    const poster =
      rawImg && !rawImg.startsWith("data:") ? absoluteUrl(base, rawImg) : undefined;
    const episodes: Episode[] = [];
    const seen = new Set<string>();

    for (const a of doc.select('a[href*="-bolum"]')) {
      const href = a.attr("href");
      if (!href) continue;
      const parsed = parseSeasonEpisode(href, 1) ?? parseSeasonEpisode(a.text(), 1);
      const sNum = parsed?.season ?? 1;
      const epNum =
        parsed?.episode ??
        (Number.parseInt(/-(\d+)-bolum/i.exec(href)?.[1] ?? /(\d+)/.exec(a.text())?.[1] ?? "0", 10) || 0);
      const key = `${sNum}:${epNum}`;
      if (epNum < 1 || seen.has(key)) continue;
      seen.add(key);
      episodes.push({
        streamId: `ep:${slug}:${sNum}:${epNum}`,
        season: sNum,
        episode: epNum,
        title: sNum > 1 ? `${sNum}. Sezon ${epNum}. Bölüm` : `${epNum}. Bölüm`,
      });
    }
    episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const seasons: SeasonSummary[] = Array.from(
      new Set(episodes.map((e) => e.season)),
    ).map((s) => ({
      id: String(s),
      season: s,
      title: `${s}. Sezon`,
      episodeCount: episodes.filter((e) => e.season === s).length,
    }));

    return {
      nativeId,
      type: "series",
      isAnime: true,
      title,
      poster,
      backdrop: poster,
      genres: ["Anime"],
      seasons,
      episodes,
    };
  },

  async getStreams(streamId) {
    try {
      const base = await resolveBaseUrl("urls.anime.anizm.base", DEFAULT_BASE, "mirrorUrl");
      let slug = "";
      let sNum = 1;
      let eNum = 1;
      let fallbackTitles: string[] = [];

      if (streamId.startsWith("ep:") || streamId.startsWith("anime:")) {
        const parts = streamId.split(":");
        slug = parts[1] ?? "";
        sNum = Number.parseInt(parts[2] ?? "1", 10) || 1;
        eNum = Number.parseInt(parts[3] ?? "1", 10) || 1;
        const cleanSlugTitle = slug
          .replace(/(?:-?(?:izle|hd|turkce|altyazili|sezon-\d+))+$/gi, "")
          .replace(/-/g, " ")
          .trim();
        fallbackTitles = cleanSlugTitle ? [cleanSlugTitle] : [];
      } else {
        const route = parseRouteId(streamId);
        sNum = route.season;
        eNum = route.episode;

        const identity = await resolveTmdbIdentity(route.id, "series");
        if (identity) {
          fallbackTitles = collectAnimeSearchTitles(identity);
          for (const q of fallbackTitles.slice(0, 3)) {
            const hits = await searchAnizmNative(q, base);
            const best = pickBestCandidate(
              hits.map((x) => ({ title: x.title, nativeId: x.nativeId })),
              identity.title,
              identity.originalTitle,
            );
            if (best) {
              slug = best.nativeId.replace(/^anime:/, "");
              break;
            }
          }
        }
      }

      const out: StreamCandidate[] = [];
      if (slug) {
        const epPages = await Promise.all([
          fetchText(`${base}/${slug}-${eNum}-bolum-izle`, {
            timeoutMs: 4_500,
            headers: buildHeaders(`${base}/`),
          }),
          fetchText(`${base}/${slug}-${eNum}-bolum`, {
            timeoutMs: 4_500,
            headers: buildHeaders(`${base}/`),
          }),
        ]);
        const epHtml = epPages.find((h): h is string => Boolean(h));
        if (epHtml) {
          const transMatches = Array.from(
            epHtml.matchAll(/data-sources=["']([^"']+\/cevirmen\/\d+)["']/g),
          ).map((m) => m[1]!);

          const translatorPayloads = await Promise.all(
            transMatches.slice(0, 6).map(async (rawTUrl) => {
              const tUrl = rawTUrl.replace(/^https?:\/\/anizm\.net\b/i, base);
              return {
                tUrl,
                tJson: await fetchJson<{ videos?: Array<{ id?: number | string }> }>(tUrl, {
                  timeoutMs: 4_500,
                  headers: { ...buildHeaders(`${base}/`), "X-Requested-With": "XMLHttpRequest" },
                }),
              };
            }),
          );

          const preferredHostRe = /vidmoly|aincrad|anizmplayer|tau|sibnet|ok\.?ru|mail\.?ru|dailymotion|vk|sendvid|mp4upload|yourupload/i;
          const videoTasks: Array<Promise<StreamCandidate[]>> = [];
          for (const { tUrl, tJson } of translatorPayloads) {
            const ranked = [...(tJson?.videos ?? [])]
              .filter((v) => Boolean(v.id))
              .sort((a, b) => {
                const aGood = preferredHostRe.test((a as { name?: string }).name ?? "") ? 1 : 0;
                const bGood = preferredHostRe.test((b as { name?: string }).name ?? "") ? 1 : 0;
                return bGood - aGood;
              });
            for (const v of ranked.slice(0, 6)) {
              const vUrl = tUrl.replace(/\/cevirmen\/\d+$/, `/video/${v.id}`);
              videoTasks.push(resolveAnizmPlayerPage(vUrl, base));
              if (videoTasks.length >= 8) break;
            }
            if (videoTasks.length >= 8) break;
          }
          if (videoTasks.length > 0) {
            out.push(...(await Promise.all(videoTasks)).flat());
          }
        }
      }

      if (out.length === 0 && fallbackTitles.length > 0) {
        out.push(...(await resolveDiziWatchAnimeFallback(fallbackTitles, sNum, eNum, "Anizm")));
      }
      return finalizeStreams(out);
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { streams: [] };
    }
  },
});
