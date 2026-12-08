import { collectAnimeSearchTitles } from "./tmdb.ts";
import { dedupeStrings } from "./text.ts";
import { fetchJson, postJson } from "./http.ts";

export { collectAnimeSearchTitles };

export interface AnimeTrackerInfo {
  tmdbId?: string;
  tvdbId?: string;
  isMovie: boolean | null;
  titles: string[];
  mappedSeason?: number;
  mappedEpisode?: number;
  absoluteEpisode?: number;
}

interface AniZipResponse {
  mappings?: {
    themoviedb_id?: number | string;
    thetvdb_id?: number | string;
    type?: string;
  };
  titles?: Record<string, string>;
  episodes?: Record<
    string,
    {
      seasonNumber?: number;
      episodeNumber?: number;
      absoluteEpisodeNumber?: number;
    }
  >;
}

interface KitsuResponse {
  data?: {
    attributes?: {
      canonicalTitle?: string;
      titles?: Record<string, string>;
      abbreviatedTitles?: string[];
      subtype?: string;
    };
  };
  included?: Array<{
    attributes?: {
      externalSite?: string;
      externalId?: string;
    };
  }>;
}

interface AniListResponse {
  data?: {
    Media?: {
      format?: string;
      title?: {
        english?: string;
        romaji?: string;
        native?: string;
      };
      synonyms?: string[];
    };
  };
}

/**
 * Resolves AniZip / Kitsu / AniList external anime tracker IDs into
 * canonical titles, TMDB/TVDB links, and mapped episode numbers.
 */
export async function resolveAnimeTrackerInfo(
  kind: "kitsu" | "mal" | "anilist" | "anidb",
  extId: string,
  episode = 1,
): Promise<AnimeTrackerInfo> {
  const result: AnimeTrackerInfo = {
    isMovie: null,
    titles: [],
  };
  if (!extId) return result;

  const rawTitles: string[] = [];
  const paramKey =
    kind === "kitsu"
      ? "kitsu_id"
      : kind === "mal"
        ? "mal_id"
        : kind === "anilist"
          ? "anilist_id"
          : "anidb_id";

  const aniZip = await fetchJson<AniZipResponse>(
    `https://api.ani.zip/mappings?${paramKey}=${encodeURIComponent(extId)}`,
    { timeoutMs: 5_000 },
  );
  if (aniZip?.mappings) {
    const m = aniZip.mappings;
    if (m.themoviedb_id) result.tmdbId = String(m.themoviedb_id);
    if (m.thetvdb_id) result.tvdbId = String(m.thetvdb_id);
    if (m.type === "MOVIE") result.isMovie = true;
    else if (m.type === "TV" || m.type === "OVA" || m.type === "ONA") {
      result.isMovie = false;
    }
    if (aniZip.titles) {
      if (aniZip.titles.en) rawTitles.push(aniZip.titles.en);
      if (aniZip.titles["x-jat"]) rawTitles.push(aniZip.titles["x-jat"]);
      if (aniZip.titles.ja) rawTitles.push(aniZip.titles.ja);
    }
    const epInfo = aniZip.episodes?.[String(episode)];
    if (epInfo) {
      if (epInfo.seasonNumber && epInfo.seasonNumber > 0) {
        result.mappedSeason = epInfo.seasonNumber;
      }
      if (epInfo.episodeNumber && epInfo.episodeNumber > 0) {
        result.mappedEpisode = epInfo.episodeNumber;
      }
      if (epInfo.absoluteEpisodeNumber && epInfo.absoluteEpisodeNumber > 0) {
        result.absoluteEpisode = epInfo.absoluteEpisodeNumber;
      }
    }
  }

  if ((!result.tmdbId && rawTitles.length === 0) || (kind === "kitsu" && rawTitles.length === 0)) {
    if (kind === "kitsu") {
      const kData = await fetchJson<KitsuResponse>(
        `https://kitsu.io/api/edge/anime/${encodeURIComponent(extId)}?include=mappings`,
        { timeoutMs: 5_000 },
      );
      const attr = kData?.data?.attributes;
      if (attr) {
        if (attr.canonicalTitle) rawTitles.push(attr.canonicalTitle);
        if (attr.titles?.en) rawTitles.push(attr.titles.en);
        if (attr.titles?.en_jp) rawTitles.push(attr.titles.en_jp);
        if (attr.titles?.ja_jp) rawTitles.push(attr.titles.ja_jp);
        for (const abbr of attr.abbreviatedTitles ?? []) {
          rawTitles.push(abbr);
        }
        if (result.isMovie === null && attr.subtype) {
          result.isMovie = attr.subtype.toLowerCase() === "movie";
        }
      }
      for (const inc of kData?.included ?? []) {
        const site = inc.attributes?.externalSite;
        const val = inc.attributes?.externalId;
        if (!result.tvdbId && val && (site === "thetvdb/series" || site === "thetvdb")) {
          result.tvdbId = val.split("/")[0];
        }
      }
    } else if (kind === "anilist" || kind === "mal") {
      const numericExt = Number.parseInt(extId, 10);
      if (!Number.isNaN(numericExt)) {
        const gqlVar = kind === "mal" ? { idMal: numericExt } : { id: numericExt };
        const gqlQuery =
          kind === "mal"
            ? "query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { format title { english romaji native } synonyms } }"
            : "query ($id: Int) { Media(id: $id, type: ANIME) { format title { english romaji native } synonyms } }";
        const al = await postJson<AniListResponse>(
          "https://graphql.anilist.co",
          { query: gqlQuery, variables: gqlVar },
          { timeoutMs: 5_000 },
        );
        const media = al?.data?.Media;
        if (media) {
          if (media.title?.english) rawTitles.push(media.title.english);
          if (media.title?.romaji) rawTitles.push(media.title.romaji);
          if (media.title?.native) rawTitles.push(media.title.native);
          for (const syn of (media.synonyms ?? []).slice(0, 4)) {
            rawTitles.push(syn);
          }
          if (result.isMovie === null && media.format) {
            result.isMovie = media.format === "MOVIE";
          }
        }
      }
    }
  }

  result.titles = dedupeStrings(rawTitles);
  return result;
}
