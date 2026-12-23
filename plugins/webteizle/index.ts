import { definePlugin, html } from "vessel";
import type {
  AudioType,
  HomeFeed,
  MediaDetail,
  MediaSummary,
  SearchPage,
  StreamCandidate,
} from "vessel";
import { resolveBaseUrl } from "./shared/core/config.ts";
import {
  buildHeaders,
  fetchJson,
  fetchText,
  postForm,
  rethrowIfDomainBlocked,
} from "./shared/core/http.ts";
import {
  finalizeStreams,
  getTmdbBackedMovieDetails,
  getTmdbMovieHomeSections,
  parseRouteId,
  pickBestCandidate,
  searchTmdbBackedCatalog,
} from "./shared/core/plugin-helpers.ts";
import { cleanTitle, extractYear, slugify } from "./shared/core/text.ts";
import { resolveTmdbIdentity } from "./shared/core/tmdb.ts";
import { extractByEmbedUrl } from "./shared/extractors/video-hosts.ts";

const DEFAULT_BASE = "https://webteizle.info";

interface AlternatifItem {
  id: string;
  baslik?: string;
  kalite?: string;
}

interface SearchApiResponse {
  status?: string;
  results?: {
    filmler?: {
      results?: Array<{ url?: string; title?: string }>;
    };
  };
}

async function findFilmPage(
  base: string,
  titleTr: string,
  titleEn: string,
  year?: number,
): Promise<{ url: string; body: string } | null> {
  const candidates: string[] = [];
  const slugTr = slugify(titleTr);
  const slugEn = slugify(titleEn);

  if (slugTr) {
    candidates.push(
      `${base}/hakkinda/${slugTr}`,
      `${base}/izle/dublaj/${slugTr}`,
      `${base}/izle/altyazi/${slugTr}`,
    );
  }
  if (slugEn && slugEn !== slugTr) {
    candidates.push(
      `${base}/hakkinda/${slugEn}`,
      `${base}/izle/dublaj/${slugEn}`,
      `${base}/izle/altyazi/${slugEn}`,
    );
  }

  const candidateResults = await Promise.all(
    candidates.map(async (url) => ({
      url,
      body: await fetchText(url, {
        timeoutMs: 6_000,
        headers: buildHeaders(`${base}/`),
      }),
    })),
  );
  for (const cand of candidateResults) {
    if (cand.body && /data-id=["']?\d+/i.test(cand.body) && cand.body.includes("wip")) {
      return { url: cand.url, body: cand.body };
    }
  }

  for (const query of [cleanTitle(titleTr), cleanTitle(titleEn), titleTr, titleEn].filter(Boolean)) {
    const res = await postForm(
      `${base}/ajax/arama.asp`,
      { q: query },
      {
        timeoutMs: 8_000,
        headers: {
          Referer: `${base}/`,
          "X-Requested-With": "XMLHttpRequest",
        },
      },
    );
    if (!res || res.status < 200 || res.status >= 300) continue;
    try {
      const data = res.json<SearchApiResponse>();
      const results = (data.results?.filmler?.results ?? []).filter(
        (r) => Boolean(r.url && r.title && !r.url.includes("/fragman/")),
      );
      const best = pickBestCandidate(
        results.map((r) => ({
          title: cleanTitle(r.title ?? ""),
          url: r.url!,
          year: extractYear(r.title ?? ""),
        })),
        cleanTitle(titleTr),
        cleanTitle(titleEn),
        year,
      );
      if (best?.url) {
        const pageUrl = best.url.startsWith("http")
          ? best.url
          : `${base}${best.url.startsWith("/") ? "" : "/"}${best.url}`;
        const body = await fetchText(pageUrl, {
          timeoutMs: 8_000,
          headers: buildHeaders(`${base}/`),
        });
        if (body) return { url: pageUrl, body };
      }
    } catch (err) {
      rethrowIfDomainBlocked(err);
      continue;
    }
  }
  return null;
}

function resolveEmbedToken(embedHtml: string): string | null {
  const doc = html.parse(embedHtml);
  const iframeSrc = doc.selectOne("iframe[src]")?.attr("src");
  if (iframeSrc && !iframeSrc.includes("reCAPTCHADATA")) return iframeSrc;

  const short = /(vidmoly|okru|sibnet|mailru|filemoon)\s*\(\s*'([^']+)'/i.exec(embedHtml);
  if (!short?.[1] || !short[2]) return null;
  const host = short[1].toLowerCase();
  const vid = short[2];
  if (host === "vidmoly") return `https://vidmoly.biz/embed-${vid}.html`;
  if (host === "okru") return `https://ok.ru/videoembed/${vid}`;
  if (host === "sibnet") return `https://video.sibnet.ru/shell.php?videoid=${vid}`;
  if (host === "filemoon") return `https://bysezoxexe.com/e/${vid}`;
  if (host === "mailru") {
    const normalized = vid.replace(/^\/+/, "").replace(/^([^/]+\/[^/]+)\/(.+)$/, "$1/video/embed/$2");
    return `https://my.mail.ru/${normalized}`;
  }
  return null;
}

export default definePlugin({
  async getHomeFeed(): Promise<HomeFeed> {
    try {
      const { popularMovies, topMovies } = await getTmdbMovieHomeSections({
        idPrefix: "webteizle",
      });
      const sections: HomeFeed["sections"] = [
        { id: "popular", title: "Popüler Filmler", layout: "poster" as const, items: popularMovies },
        { id: "top", title: "Yüksek Puanlı Filmler", layout: "poster" as const, items: topMovies },
      ].filter((s) => s.items.length > 0);
      return { sections };
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { sections: [] };
    }
  },

  async search(query, _filters, page): Promise<SearchPage> {
    try {
      return await searchTmdbBackedCatalog({
        idPrefix: "webteizle",
        query,
        mediaType: "movie",
        page,
      });
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { items: [], hasMore: false };
    }
  },

  async getDetails(nativeId): Promise<MediaDetail> {
    return getTmdbBackedMovieDetails({
      nativeId,
      idPrefix: "webteizle",
      mediaType: "movie",
    });
  },

  async getStreams(streamId) {
    try {
      const base = await resolveBaseUrl(
        "urls.movies.webteizle.base",
        DEFAULT_BASE,
        "mirrorUrl",
      );
      const route = parseRouteId(streamId);
      const identity = await resolveTmdbIdentity(route.id, "movie");
      if (!identity) return { streams: [] };

      const page = await findFilmPage(
        base,
        identity.title,
        identity.originalTitle,
        identity.year,
      );
      if (!page) return { streams: [] };

      const doc = html.parse(page.body);
      const filmId =
        doc.selectOne("#wip[data-id]")?.attr("data-id") ??
        doc.selectOne("[data-id]")?.attr("data-id") ??
        /data-id="(\d+)"/.exec(page.body)?.[1];
      if (!filmId) return { streams: [] };

      const diller: Array<{ dil: string; audioType: AudioType }> = [];
      if (page.body.includes("/izle/dublaj/") || page.url.includes("/izle/dublaj/")) {
        diller.push({ dil: "0", audioType: "dub" });
      }
      if (page.body.includes("/izle/altyazi/") || page.url.includes("/izle/altyazi/")) {
        diller.push({ dil: "1", audioType: "sub" });
      }
      if (diller.length === 0) {
        diller.push({ dil: "0", audioType: "dub" }, { dil: "1", audioType: "sub" });
      }

      const langResults = await Promise.all(
        diller.map(async (d) => {
          const altRes = await postForm(
            `${base}/ajax/dataAlternatif3.asp`,
            { filmid: filmId, dil: d.dil, s: "", b: "", bot: "0" },
            {
              timeoutMs: 6_000,
              headers: {
                Referer: page.url,
                Origin: base,
                "X-Requested-With": "XMLHttpRequest",
              },
            },
          );
          if (!altRes || altRes.status < 200 || altRes.status >= 300) return [];

          let list: AlternatifItem[] = [];
          try {
            const j = altRes.json<{ status?: string; data?: AlternatifItem[] }>();
            if (j.status === "success" && Array.isArray(j.data)) list = j.data;
          } catch {
            return [];
          }

          const filtered = list.filter((item) => {
            const nameLower = (item.baslik ?? "").toLowerCase();
            return nameLower !== "pixel" && nameLower !== "netu";
          });

          const nested = await Promise.all(
            filtered.slice(0, 6).map(async (item) => {
              const embRes = await postForm(
                `${base}/ajax/dataEmbed.asp`,
                { id: String(item.id) },
                {
                  timeoutMs: 6_000,
                  headers: {
                    Referer: page.url,
                    Origin: base,
                    "X-Requested-With": "XMLHttpRequest",
                  },
                },
              );
              if (!embRes || embRes.status < 200 || embRes.status >= 300) return [];
              const embedSrc = resolveEmbedToken(embRes.text());
              if (!embedSrc) return [];
              return extractByEmbedUrl(embedSrc, {
                sourceLabel: "Webteİzle",
                audioType: d.audioType,
                referer: `${base}/`,
              });
            }),
          );
          return nested.flat();
        }),
      );
      const streams = langResults.flat();

      return finalizeStreams(streams);
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return { streams: [] };
    }
  },
});
