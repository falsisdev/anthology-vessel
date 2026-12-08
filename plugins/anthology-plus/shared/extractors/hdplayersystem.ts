import type { StreamCandidate } from "vessel";
import { postForm, safeRequest } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import {
  extractInlineVttSubtitles,
  normalizeUrl,
  prefixLabel,
} from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface PlayerHashResponse {
  securedLink?: string;
  videoSource?: string;
}

export async function extractHdPlayerSystem(
  rawUrlOrHash: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const clean = rawUrlOrHash.trim();
  const hash =
    /^[a-f0-9]{16,64}$/i.test(clean)
      ? clean
      : /hdplayersystem\.com\/(?:video\/|player\/index\.php\?data=)([a-f0-9]{16,64})/i.exec(
          clean,
        )?.[1];
  if (!hash) return [];

  const res = await postForm(
    `https://hdplayersystem.com/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`,
    {
      hash,
      r: opts.referer ?? "https://animom.org/",
    },
    {
      timeoutMs: 9_000,
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Referer: `https://hdplayersystem.com/video/${hash}`,
        Origin: "https://hdplayersystem.com",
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

  const streamUrl = payload?.securedLink ?? payload?.videoSource;
  if (!streamUrl || !streamUrl.startsWith("http")) return [];

  return [
    createStream({
      url: streamUrl,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}HDPlayer • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { Referer: "https://hdplayersystem.com/" },
    }),
  ];
}

export async function extractVidpapi(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const url = normalizeUrl(rawUrl);
  const pathPart = url.split("?")[0]?.split("/").filter(Boolean).pop() ?? "";
  const queryId = /[?&]data=([a-zA-Z0-9_-]+)/.exec(url)?.[1];
  const videoId = queryId ?? pathPart;
  if (!videoId) return [];

  const origin = new URL(url).origin;
  const pageRes = await safeRequest(url, {
    timeoutMs: 10_000,
    headers: { Referer: opts.referer ?? `${origin}/` },
  });
  if (!pageRes || pageRes.status < 200 || pageRes.status >= 400) return [];

  const embedHtml = pageRes.text();
  const rawSetCookie =
    pageRes.headers["set-cookie"] ?? pageRes.headers["Set-Cookie"] ?? "";
  const cookieMatch = /fireplayer_player=([^;]+)/.exec(rawSetCookie);

  const headers: Record<string, string> = {
    Referer: url,
    Origin: origin,
    "X-Requested-With": "XMLHttpRequest",
  };
  if (cookieMatch?.[1]) {
    headers["Cookie"] = `fireplayer_player=${cookieMatch[1]}`;
  }

  const apiRes = await postForm(
    `${origin}/player/index.php?data=${encodeURIComponent(videoId)}&do=getVideo`,
    { data: videoId, do: "getVideo" },
    { timeoutMs: 10_000, headers },
  );
  if (!apiRes || apiRes.status < 200 || apiRes.status >= 300) return [];

  const apiText = apiRes.text();
  const secMatch = /"securedLink"\s*:\s*"([^"]+)"/.exec(apiText);
  const secured = secMatch?.[1]?.replace(/\\\//g, "/");
  if (!secured || !secured.startsWith("http")) return [];

  const subs = extractInlineVttSubtitles(embedHtml, { Referer: `${origin}/` });
  return [
    createStream({
      url: secured,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}Vidpapi • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { Referer: opts.referer ?? `${origin}/` },
      subtitles: subs,
    }),
  ];
}
