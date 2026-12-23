import { definePlugin } from "vessel";
import type {
  ResolvedSubtitle,
  SubtitleCandidate,
  SubtitleFormat,
  SubtitleQuery,
} from "vessel";
import {
  DEFAULT_USER_AGENT,
  fetchJson,
  rethrowIfDomainBlocked,
  safeRequest,
} from "./shared/core/http.ts";
import { resolveTmdbIdentity } from "./shared/core/tmdb.ts";

interface RestOpenSubItem {
  IDSubtitleFile?: string;
  SubFileName?: string;
  SubFormat?: string;
  SubEncoding?: string;
  SubDownloadLink?: string;
  SubDownloadsCnt?: string;
  MovieReleaseName?: string;
  SubHearingImpaired?: string;
  ISO639?: string;
}

interface StremioSubResponse {
  subtitles?: Array<{
    id?: string;
    url?: string;
    lang?: string;
    subtitleFileName?: string;
    movieReleaseName?: string;
  }>;
}

interface VesselArchiveRuntime {
  gunzip(bytes: Uint8Array): Uint8Array;
  decodeText(bytes: Uint8Array, encoding?: string): string;
}

function getRuntimeArchive(): VesselArchiveRuntime | null {
  const g = globalThis as unknown as {
    vessel?: { archive?: VesselArchiveRuntime };
  };
  return g.vessel?.archive ?? null;
}

function mapFormat(raw?: string): SubtitleFormat {
  const lower = (raw ?? "srt").toLowerCase();
  if (lower === "vtt" || lower === "ass" || lower === "ssa") return lower;
  return "srt";
}

function mapRestLangToIso2(iso?: string): string {
  const l = (iso ?? "tr").toLowerCase();
  if (l === "tur" || l === "tr") return "tr";
  if (l === "eng" || l === "en") return "en";
  return l.slice(0, 2) || "tr";
}

async function resolveImdbId(query: SubtitleQuery): Promise<string | null> {
  if (query.externalIds?.imdb?.startsWith("tt")) {
    return query.externalIds.imdb;
  }
  const typeHint: "movie" | "series" =
    query.mediaType === "movie" ? "movie" : "series";
  if (query.externalIds?.tmdb) {
    const id = await resolveTmdbIdentity(String(query.externalIds.tmdb), typeHint);
    if (id?.imdbId?.startsWith("tt")) return id.imdbId;
  }
  if (query.title?.trim()) {
    const id = await resolveTmdbIdentity(
      query.originalTitle?.trim() || query.title.trim(),
      typeHint,
    );
    if (id?.imdbId?.startsWith("tt")) return id.imdbId;
  }
  return null;
}

export default definePlugin({
  async searchSubtitles(query: SubtitleQuery): Promise<SubtitleCandidate[]> {
    try {
      const imdbId = await resolveImdbId(query);
      if (!imdbId) return [];

      const numericImdb = imdbId.replace(/^tt/i, "");
      const isSeries = query.mediaType !== "movie";
      const s = query.season ?? 1;
      const e = query.episode ?? 1;

      const wantedLangs = new Set(
        (query.preferredLanguages?.length ? query.preferredLanguages : ["tr", "en"]).map(
          (l) => l.toLowerCase().slice(0, 2),
        ),
      );
      const restLangs = wantedLangs.has("en") ? "tur,eng" : "tur";
      const restPath = isSeries
        ? `https://rest.opensubtitles.org/search/episode-${e}/imdbid-${numericImdb}/season-${s}/sublanguageid-${restLangs}`
        : `https://rest.opensubtitles.org/search/imdbid-${numericImdb}/sublanguageid-${restLangs}`;
      const stremioUrl = isSeries
        ? `https://opensubtitles-v3.strem.io/subtitles/series/${imdbId}:${s}:${e}.json`
        : `https://opensubtitles-v3.strem.io/subtitles/movie/${imdbId}.json`;

      const [restRes, stremioRes] = await Promise.allSettled([
        fetchJson<RestOpenSubItem[]>(restPath, {
          timeoutMs: 7_000,
          headers: {
            "User-Agent": DEFAULT_USER_AGENT,
            "X-User-Agent": "TemporaryUserAgent",
          },
        }),
        fetchJson<StremioSubResponse>(stremioUrl, {
          timeoutMs: 6_000,
        }),
      ]);

      const out: SubtitleCandidate[] = [];
      const seenLabels = new Set<string>();

      if (restRes.status === "fulfilled" && Array.isArray(restRes.value)) {
        const sorted = [...restRes.value]
          .filter((r) => Boolean(r.SubDownloadLink))
          .sort(
            (a, b) =>
              Number.parseInt(b.SubDownloadsCnt ?? "0", 10) -
              Number.parseInt(a.SubDownloadsCnt ?? "0", 10),
          );
        for (const item of sorted.slice(0, 20)) {
          const lang = mapRestLangToIso2(item.ISO639);
          if (!wantedLangs.has(lang)) continue;
          const format = mapFormat(item.SubFormat);
          const enc = item.SubEncoding?.trim() || "CP1254";
          const payload = encodeURIComponent(
            `${item.SubDownloadLink!}|${enc}|${format}`,
          );
          const rel = item.MovieReleaseName || item.SubFileName || "OpenSubtitles";
          const dl = Number.parseInt(item.SubDownloadsCnt ?? "0", 10) || 0;
          const langLabel =
            lang === "tr" ? "Türkçe" : lang === "en" ? "English" : lang.toUpperCase();
          const label = `${langLabel} • ${rel}`;
          if (seenLabels.has(`${lang}:${rel}`)) continue;
          seenLabels.add(`${lang}:${rel}`);
          out.push({
            id: `rest:${payload}`,
            lang,
            label,
            format,
            releaseName: rel,
            sourceName: "OpenSubtitles REST",
            downloads: dl,
            hearingImpaired: item.SubHearingImpaired === "1",
          });
        }
      } else if (restRes.status === "rejected") {
        rethrowIfDomainBlocked(restRes.reason);
      }

      if (stremioRes.status === "fulfilled" && Array.isArray(stremioRes.value?.subtitles)) {
        for (const sub of stremioRes.value.subtitles) {
          if (!sub.url) continue;
          const lang = mapRestLangToIso2(sub.lang);
          if (!wantedLangs.has(lang)) continue;
          const rel = sub.movieReleaseName || sub.subtitleFileName || "OpenSubtitles v3";
          if (seenLabels.has(`${lang}:${rel}`)) continue;
          seenLabels.add(`${lang}:${rel}`);
          out.push({
            id: `url:${encodeURIComponent(sub.url)}`,
            lang,
            label: `${lang === "tr" ? "Türkçe" : "English"} • ${rel}`,
            format: "srt",
            releaseName: rel,
            sourceName: "OpenSubtitles v3",
          });
          if (out.length >= 30) break;
        }
      } else if (stremioRes.status === "rejected") {
        rethrowIfDomainBlocked(stremioRes.reason);
      }

      out.sort((a, b) => {
        if (a.lang !== b.lang) return a.lang === "tr" ? -1 : 1;
        return (b.downloads ?? 0) - (a.downloads ?? 0);
      });
      return out;
    } catch (err) {
      rethrowIfDomainBlocked(err);
      return [];
    }
  },

  async resolveSubtitle(subtitleId: string): Promise<ResolvedSubtitle> {
    if (subtitleId.startsWith("url:")) {
      const url = decodeURIComponent(subtitleId.slice(4));
      const cleanPath = url.split("?")[0]?.toLowerCase() ?? "";
      const detectedFmt = cleanPath.endsWith(".vtt")
        ? "vtt"
        : cleanPath.endsWith(".ass")
          ? "ass"
          : cleanPath.endsWith(".ssa")
            ? "ssa"
            : "srt";
      return {
        format: mapFormat(detectedFmt),
        source: { kind: "url", url },
      };
    }

    if (subtitleId.startsWith("rest:")) {
      const decoded = decodeURIComponent(subtitleId.slice(5));
      const [rawUrl = "", rawEnc = "CP1254", rawFmt = "srt"] = decoded.split("|");
      const format = mapFormat(rawFmt);
      const res = await safeRequest(rawUrl, {
        timeoutMs: 10_000,
        headers: { "User-Agent": DEFAULT_USER_AGENT },
      });
      if (!res || res.status < 200 || res.status >= 300) {
        throw new Error(`Altyazı indirilemedi (${res?.status ?? "network"})`);
      }

      const rawBytes = res.bytes();
      const archiveRt = getRuntimeArchive();
      const isGzip = rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
      const isCp1254 = /1254|win|latin5/i.test(rawEnc);
      const encoding = isCp1254 ? "windows-1254" : "utf-8";

      if (archiveRt) {
        const plainBytes = isGzip ? archiveRt.gunzip(rawBytes) : rawBytes;
        const content = archiveRt.decodeText(plainBytes, encoding);
        return {
          format,
          source: { kind: "inline_content", content },
        };
      }
      if (isGzip) {
        throw new Error("Sıkıştırılmış altyazı açılamadı (archive modülü kullanılamıyor).");
      }

      return {
        format,
        source: { kind: "inline_content", content: res.text(encoding) },
      };
    }

    throw new Error(`Bilinmeyen altyazı kimliği: ${subtitleId}`);
  },
});
