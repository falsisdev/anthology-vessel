import type { StreamCandidate } from "vessel";
import { DEFAULT_USER_AGENT, fetchJson } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { normalizeUrl, prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface RumbleEmbedResponse {
  u?: { hls?: string | { url?: string } };
  ua?: { hls?: { auto?: { url?: string } } };
}

export async function extractRumble(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const url = normalizeUrl(rawUrl);
  const vid = /rumble\.com\/embed\/([a-zA-Z0-9]+)/i.exec(url)?.[1];
  if (!vid) return [];

  const data = await fetchJson<RumbleEmbedResponse>(
    `https://rumble.com/embedJS/u3/?request=video&ver=2&v=${vid}`,
    { timeoutMs: 8_000 },
  );
  const rawHls =
    (typeof data?.u?.hls === "string" ? data.u.hls : data?.u?.hls?.url) ??
    data?.ua?.hls?.auto?.url;
  if (!rawHls || !rawHls.startsWith("http")) return [];

  return [
    createStream({
      url: rawHls,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}Rumble • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { "User-Agent": DEFAULT_USER_AGENT },
    }),
  ];
}
