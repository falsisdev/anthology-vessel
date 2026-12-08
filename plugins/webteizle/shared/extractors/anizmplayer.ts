import type { StreamCandidate } from "vessel";
import { postForm } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { normalizeUrl, prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface PlayerHashResponse {
  securedLink?: string;
  videoSource?: string;
}

export async function extractAnizmPlayer(
  rawUrlOrHash: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const clean = normalizeUrl(rawUrlOrHash);
  const fullMatch =
    /^(https?:\/\/[^/]+)\/(?:video\/|player\/index\.php\?data=)([a-f0-9]{16,64})/i.exec(
      clean,
    );
  const origin = fullMatch?.[1] ?? "https://anizmplayer.com";
  const hash =
    fullMatch?.[2] ?? (/^[a-f0-9]{16,64}$/i.test(clean) ? clean : undefined);
  if (!hash) return [];

  const res = await postForm(
    `${origin}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`,
    {
      hash,
      r: opts.referer ?? "https://diziwatch.org/",
    },
    {
      timeoutMs: 8_500,
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${origin}/video/${hash}`,
        Origin: origin,
      },
    },
  );
  if (!res || res.status < 200 || res.status >= 300) return [];

  let payload: PlayerHashResponse | null = null;
  try {
    payload = res.json<PlayerHashResponse>();
  } catch {
    return [];
  }

  const streamUrl = payload?.videoSource ?? payload?.securedLink;
  if (!streamUrl || !streamUrl.startsWith("http")) return [];

  const hostTag = origin.includes("asyaanimeleri") ? "AsyaPlayer" : "AnizmPlayer";
  return [
    createStream({
      url: streamUrl,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}${hostTag} • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { Referer: `${origin}/` },
    }),
  ];
}
