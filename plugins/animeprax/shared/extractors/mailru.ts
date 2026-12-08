import type { StreamCandidate } from "vessel";
import { fetchJson, fetchText } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { normalizeUrl, prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface MailRuMetaResponse {
  videos?: Array<{ key?: string; url?: string }>;
}

export async function extractMailRu(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const url = normalizeUrl(rawUrl);
  const directVid =
    /\/embed\/(\d+)/.exec(url)?.[1] ?? /meta\/(\d+)/.exec(url)?.[1];
  let metaUrl = directVid ? `https://my.mail.ru/+/video/meta/${directVid}` : "";
  const referer = url.startsWith("http") ? url : "https://my.mail.ru/";

  if (!metaUrl) {
    const embHtml = await fetchText(url, {
      timeoutMs: 8_000,
      headers: { Referer: opts.referer ?? "https://my.mail.ru/" },
    });
    const m = embHtml
      ? /metadataUrl["']?\s*:\s*["']([^"']+)["']/.exec(embHtml)?.[1] ??
        /(\/+\/my\.mail\.ru\/\+\/video\/meta\/[^"'\s]+)/.exec(embHtml)?.[1]
      : undefined;
    if (m) metaUrl = normalizeUrl(m);
  }
  if (!metaUrl) return [];

  const data = await fetchJson<MailRuMetaResponse>(metaUrl, {
    timeoutMs: 8_000,
    headers: { Referer: referer },
  });
  const prefix = prefixLabel(opts);
  const out: StreamCandidate[] = [];
  for (const v of data?.videos ?? []) {
    if (!v.url) continue;
    const quality = v.key || "720p";
    out.push(
      createStream({
        url: normalizeUrl(v.url),
        kind: "mp4",
        quality,
        label: `${prefix}Mail.ru • ${quality.toUpperCase()} MP4`,
        audioType: opts.audioType,
        language: opts.language,
        headers: { Referer: referer },
      }),
    );
  }
  return out;
}
