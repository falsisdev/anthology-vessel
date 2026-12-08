import { unpack } from "vessel";
import type { StreamCandidate } from "vessel";
import { fetchText } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { normalizeUrl, prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

export async function extractMp4Upload(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  let url = normalizeUrl(rawUrl);
  const idMatch = /mp4upload\.com\/(?:embed-)?([a-zA-Z0-9]+)/i.exec(url);
  if (idMatch?.[1]) {
    url = `https://www.mp4upload.com/embed-${idMatch[1]}.html`;
  }

  let htmlText = await fetchText(url, {
    timeoutMs: 9_000,
    headers: { Referer: opts.referer ?? "https://www.mp4upload.com/" },
  });
  if (!htmlText) return [];

  let srcMatch = /src\s*:\s*["'](https?:\/\/[^"'\s<>]+\.mp4[^"'\s<>]*)["']/i.exec(
    htmlText,
  );
  if (!srcMatch && /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k/i.test(htmlText)) {
    try {
      const packer = /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k[\s\S]*?<\/script>/i.exec(
        htmlText,
      )?.[0];
      if (packer) {
        htmlText = unpack(packer);
        srcMatch = /src\s*:\s*["'](https?:\/\/[^"'\s<>]+\.mp4[^"'\s<>]*)["']/i.exec(
          htmlText,
        );
      }
    } catch {
      // Ignore unpack failure.
    }
  }
  const mp4Url = srcMatch?.[1];
  if (!mp4Url) return [];

  return [
    createStream({
      url: mp4Url,
      kind: "mp4",
      quality: "1080p",
      label: `${prefixLabel(opts)}MP4Upload • 1080p MP4`,
      audioType: opts.audioType,
      language: opts.language,
      headers: { Referer: "https://www.mp4upload.com/" },
    }),
  ];
}
