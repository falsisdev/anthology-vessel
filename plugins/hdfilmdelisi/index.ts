import { definePlugin, html } from "vessel";
import type {
  HomeFeed,
  MediaDetail,
  MediaSummary,
  SearchPage,
  StreamCandidate,
} from "vessel";
import { resolveBaseUrl } from "./shared/core/config.ts";
import {
  extractVidmodyEmbed,
  resolveHdFilmDelisiByIdentity,
} from "./shared/core/sources/hdfilmdelisi.ts";
import type {
  DelisiFilmRecord,
  DelisiListResponse,
} from "./shared/core/sources/hdfilmdelisi.ts";
import {
  buildHeaders,
  fetchJson,
  fetchText,
  rethrowIfDomainBlocked,
} from "./shared/core/http.ts";
import {
  dedupeMediaSummaries,
  finalizeStreams,
  parseRouteId,
} from "./shared/core/plugin-helpers.ts";
import {
  absoluteUrl,
  decodeHtmlEntities,
  extractYear,
  slugify,
  ultraClean,
} from "./shared/core/text.ts";
import { resolveTmdbIdentity } from "./shared/core/tmdb.ts";
import { extractVixolity } from "./shared/extractors/vixolity.ts";

const DEFAULT_BASE = "https://hdfilmdelisi1.com";

function parseDelisiSsrCards(rawHtml: string, base: string): MediaSummary[] {
  const doc = html.parse(rawHtml);
  const out: MediaSummary[] = [];
  const seen = new Set<string>();
  for (const a of doc.select('a[href*="/film/"], a[href*="/dizi/"]')) {
    const href = a.attr("href") ?? "";
    const m = /\/(film|dizi)\/([a-z0-9-]+)\/?$/i.exec(href);
    if (!m?.[1] || !m[2]) continue;
    const kind: "movie" | "series" = m[1].toLowerCase() === "dizi" ? "series" : "movie";
    const slug = m[2];
    const nativeId = `${kind}:${slug}`;
    if (seen.has(nativeId)) continue;
    const img = a.selectOne("img");
    const rawTitle =
      a.attr("title") || img?.attr("alt") || a.selectOne("h2, h3, p")?.text() || "";
    const title = decodeHtmlEntities(rawTitle)
      .replace(/\s+izle$/i, "")
      .trim();
    if (!title || title.length < 2) continue;
    seen.add(nativeId);
    const posterRaw = img?.attr("data-src") || img?.attr("src");
    out.push({
      nativeId,
      type: kind,
      title,
      year: extractYear(title),
      poster: posterRaw && !posterRaw.startsWith("data:") ? absoluteUrl(base, posterRaw) : undefined,
    });
  }
  return out;
}

function mapDelisiCard(f: DelisiFilmRecord, base: string): MediaSummary | null {
  const slug = String(f.slug ?? f.id ?? "").trim();
  const title = (f.baslik || f.title || "").trim();
  if (!slug || !title) return null;
  return {
    nativeId: `movie:${slug}`,
    type: "movie",
    title,
    year: extractYear(String(f.yayinYili ?? "")),
    poster: f.afis ? absoluteUrl(base, f.afis) : undefined,
  };
}

export default definePlugin({
  async getHomeFeed(): Promise<HomeFeed> {
    try {
      const base = await resolveBaseUrl(
        "urls.movies.hdfilmdelisi.base",
        DEFAULT_BASE,
        "mirrorUrl",
      );
      const htmlHeaders = {
        ...buildHeaders(`${base}/`),
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      };
      const [data, homeHtml, kesfetHtml] = await Promise.all([
        fetchJson<DelisiListResponse>(
          `${base}/api/films?page=1&sort=newest&limit=28`,
          { timeoutMs: 5_000, headers: buildHeaders(`${base}/`) },
        ),
        fetchText(`${base}/`, { timeoutMs: 10_000, headers: htmlHeaders }),
        fetchText(`${base}/film-kesfet`, { timeoutMs: 10_000, headers: htmlHeaders }),
      ]);
      const apiItems = (data?.results ?? data?.films ?? [])
        .map((f) => mapDelisiCard(f, base))
        .filter((x): x is MediaSummary => x !== null);
      const ssrHome = homeHtml ? parseDelisiSsrCards(homeHtml, base) : [];
      const ssrKesfet = kesfetHtml ? parseDelisiSsrCards(kesfetHtml, base) : [];
      const newest = dedupeMediaSummaries([...apiItems, ...ssrHome]).slice(0, 36);
      const discover = dedupeMediaSummaries(ssrKesfet).slice(0, 36);
      const sections = [
        { id: "newest", title: "Yeni Eklenen Filmler", layout: "poster" as const, items: newest },
        { id: "discover", title: "Film Keşfet", layout: "poster" as const, items: discover },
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
      const base = await resolveBaseUrl(
        "urls.movies.hdfilmdelisi.base",
        DEFAULT_BASE,
        "mirrorUrl",
      );
      const data = await fetchJson<DelisiListResponse>(
        `${base}/api/search?q=${encodeURIComponent(query.trim())}`,
        { timeoutMs: 5_000, headers: buildHeaders(`${base}/`) },
      );
      const apiItems = (data?.results ?? data?.films ?? [])
        .map((f) => mapDelisiCard(f, base))
        .filter((x): x is MediaSummary => x !== null);
      if (apiItems.length > 0) return { items: apiItems, hasMore: false };

      const htmlHeaders = {
        ...buildHeaders(`${base}/`),
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      };
      const guessedSlug = slugify(query);
      const [homeHtml, kesfetHtml, directFilmHtml] = await Promise.all([
        fetchText(`${base}/`, { timeoutMs: 8_000, headers: htmlHeaders }),
        fetchText(`${base}/film-kesfet`, { timeoutMs: 8_000, headers: htmlHeaders }),
        guessedSlug
          ? fetchText(`${base}/film/${guessedSlug}`, { timeoutMs: 6_000, headers: htmlHeaders })
          : Promise.resolve(null),
      ]);
      const qClean = ultraClean(query);
      const pool = dedupeMediaSummaries([
        ...(homeHtml ? parseDelisiSsrCards(homeHtml, base) : []),
        ...(kesfetHtml ? parseDelisiSsrCards(kesfetHtml, base) : []),
      ]);
      const matched = pool.filter((it) => ultraClean(it.title).includes(qClean));
      if (directFilmHtml) {
        const dDoc = html.parse(directFilmHtml);
        const title = decodeHtmlEntities(
          dDoc.selectOne("h1")?.text() ||
            dDoc.selectOne("title")?.text().split("|")[0]?.split("-")[0] ||
            query,
        )
          .replace(/\s+izle$/i, "")
          .trim();
        const poster = dDoc.selectOne('meta[property="og:image"]')?.attr("content") ?? undefined;
        matched.unshift({
          nativeId: `movie:${guessedSlug}`,
          type: "movie",
          title: title || query.trim(),
          year: extractYear(title),
          poster: poster ? absoluteUrl(base, poster) : undefined,
        });
      }
      return { items: dedupeMediaSummaries(matched), hasMore: false };
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { items: [], hasMore: false };
    }
  },

  async getDetails(nativeId): Promise<MediaDetail> {
    const base = await resolveBaseUrl(
      "urls.movies.hdfilmdelisi.base",
      DEFAULT_BASE,
      "mirrorUrl",
    );
    const slug = nativeId.replace(/^(?:movie|series):/, "");
    const pageUrl = `${base}/film/${slug}`;
    const [filmData, pageHtml] = await Promise.all([
      fetchJson<DelisiFilmRecord>(`${base}/api/films/${encodeURIComponent(slug)}`, {
        timeoutMs: 4_000,
        headers: buildHeaders(`${base}/`),
      }),
      fetchText(pageUrl, {
        headers: {
          ...buildHeaders(`${base}/`),
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      }),
    ]);

    const doc = pageHtml ? html.parse(pageHtml) : null;
    const title = decodeHtmlEntities(
      filmData?.baslik ||
        doc?.selectOne("h1")?.text() ||
        doc?.selectOne("title")?.text().split("|")[0]?.split("-")[0] ||
        slug,
    )
      .replace(/\s+izle$/i, "")
      .trim();
    const poster =
      (filmData?.afis ? absoluteUrl(base, filmData.afis) : undefined) ??
      doc?.selectOne('meta[property="og:image"]')?.attr("content") ??
      undefined;
    const imdbInPage = filmData?.imdbId ?? (pageHtml ? /(tt\d{7,})/.exec(pageHtml)?.[1] : undefined);

    return {
      nativeId: `movie:${slug}`,
      type: "movie",
      title,
      originalTitle: filmData?.orijinalBaslik,
      year: extractYear(String(filmData?.yayinYili ?? title)),
      poster,
      backdrop: poster,
      externalIds: imdbInPage ? { imdb: imdbInPage } : undefined,
      episodes: [{ streamId: `movie:${slug}`, season: 1, episode: 1, title }],
    };
  },

  async getStreams(streamId) {
    try {
      const base = await resolveBaseUrl(
        "urls.movies.hdfilmdelisi.base",
        DEFAULT_BASE,
        "mirrorUrl",
      );
      const vixBase = await resolveBaseUrl(
        "urls.movies.hdfilmdelisi.vidmody_player",
        "https://ha.vixolity.com",
      );
      const streams: StreamCandidate[] = [];

      if (streamId.startsWith("movie:") || !streamId.includes(":")) {
        const slug = streamId.replace(/^movie:/, "");
        const [apiData, pageHtml] = await Promise.all([
          fetchJson<DelisiFilmRecord>(
            `${base}/api/films/${encodeURIComponent(slug)}`,
            { timeoutMs: 4_000, headers: buildHeaders(`${base}/`) },
          ),
          fetchText(`${base}/film/${slug}`, {
            timeoutMs: 8_000,
            headers: {
              ...buildHeaders(`${base}/`),
              Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
          }),
        ]);
        const imdbId =
          apiData?.imdbId ?? (pageHtml ? /(tt\d{7,})/.exec(pageHtml)?.[1] : undefined);
        if (imdbId?.startsWith("tt")) {
          const vix = await extractVixolity({
            imdbId,
            baseUrl: vixBase,
            sourceLabel: "HDFilmDelisi",
          });
          streams.push(...vix.streams);
        }
        streams.push(...(await extractVidmodyEmbed(`${base}/film/${slug}`, base)));
        if (streams.length > 0) return finalizeStreams(streams);
      }

      const route = parseRouteId(streamId);
      const typeHint: "movie" | "series" = route.mediaType === "series" ? "series" : "movie";
      const identity = await resolveTmdbIdentity(route.id, typeHint);
      if (identity) {
        streams.push(
          ...(await resolveHdFilmDelisiByIdentity({
            identity,
            season: route.season,
            episode: route.episode,
            base,
            vixBase,
            includeVixolity: true,
          })),
        );
      }

      return finalizeStreams(streams);
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { streams: [] };
    }
  },
});
