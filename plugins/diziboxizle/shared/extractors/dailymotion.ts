import type { StreamCandidate } from "vessel";
import { fetchJson } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface DailymotionMetadataResponse {
  qualities?: {
    auto?: Array<{ url?: string }>;
  };
}

interface DailymotionApiResponse {
  stream_hls_url?: string;
}

export async function extractDailymotion(
  rawUrlOrId: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const clean = rawUrlOrId.trim();
  const videoId =
    /^[a-zA-Z0-9]{6,12}$/.test(clean)
      ? clean
      : /(?:daily\.php\?id=|\/video\/)([a-zA-Z0-9]+)/i.exec(clean)?.[1];
  if (!videoId) return [];

  const meta = await fetchJson<DailymotionMetadataResponse>(
    `https://www.dailymotion.com/player/metadata/video/${videoId}`,
    {
      timeoutMs: 8_000,
      headers: { Referer: "https://www.dailymotion.com/" },
    },
  );
  let hlsUrl = meta?.qualities?.auto?.[0]?.url;

  if (!hlsUrl) {
    const api = await fetchJson<DailymotionApiResponse>(
      `https://api.dailymotion.com/video/${videoId}?fields=stream_hls_url`,
      { timeoutMs: 8_000 },
    );
    hlsUrl = api?.stream_hls_url;
  }

  if (!hlsUrl || !hlsUrl.startsWith("http")) return [];

  return [
    createStream({
      url: hlsUrl,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}Dailymotion • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { Referer: "https://www.dailymotion.com/" },
    }),
  ];
}
