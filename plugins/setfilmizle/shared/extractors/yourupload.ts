import type { StreamCandidate } from "vessel";
import { fetchText } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { normalizeUrl, prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

export async function extractYourUpload(
  rawUrlOrId: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const clean = rawUrlOrId.trim();
  const embedId =
    /yourupload\.com\/(?:embed|watch)\/([^/?#]+)/i.exec(clean)?.[1] ??
    (/^[a-zA-Z0-9_-]{6,24}$/.test(clean) ? clean : undefined);
  if (!embedId) return [];

  const embedUrl = `https://www.yourupload.com/embed/${embedId}`;
  const htmlText = await fetchText(embedUrl, {
    timeoutMs: 8_500,
    headers: { Referer: opts.referer ?? "https://www.yourupload.com/" },
  });
  if (!htmlText) return [];

  const fileMatch =
    /file\s*:\s*["']((?:https?:)?\/\/[^"'\s<>]+\.mp4[^"'\s<>]*)["']/i.exec(htmlText) ??
    /<meta\s+property=["']og:video["']\s+content=["']((?:https?:)?\/\/[^"']+)["']/i.exec(
      htmlText,
    );
  const rawFile = fileMatch?.[1];
  if (!rawFile) return [];

  return [
    createStream({
      url: normalizeUrl(rawFile),
      kind: "mp4",
      quality: "720p",
      label: `${prefixLabel(opts)}YourUpload • 720p MP4`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { Referer: embedUrl },
    }),
  ];
}
