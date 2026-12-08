import type { StreamCandidate, SubtitleTrack } from "vessel";
import { EXOPLAYER_USER_AGENT, safeRequest } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { decodeHtmlEntities } from "../core/text.ts";
import {
  base64DecodeBinary,
  mapLangCode,
  normalizeUrl,
  prefixLabel,
} from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface FastplaySubtitle {
  file?: string;
  lang?: string;
  label?: string;
}

function decodeSpgCerceve(n: string, o: string): string | null {
  const a = base64DecodeBinary(n);
  const b = base64DecodeBinary(o);
  if (!a || !b) return null;
  let out = "";
  for (let i = 0; i < a.length; i++) {
    out += String.fromCharCode(a.charCodeAt(i) ^ b.charCodeAt(i % b.length));
  }
  const url = out.split("|")[0] ?? "";
  return url.startsWith("http") ? url : null;
}

export async function extractFastplay(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  let fastplayUrl = normalizeUrl(rawUrl);
  let fastplayReferer = opts.referer ?? fastplayUrl;

  if (fastplayUrl.includes("setplay.")) {
    const spRes = await safeRequest(fastplayUrl, {
      timeoutMs: 12_000,
      headers: { Referer: opts.referer ?? fastplayUrl },
    });
    if (!spRes || spRes.status < 200 || spRes.status >= 400) return [];
    const spHtml = spRes.text();
    const cerMatch =
      /SPG\.cerceve\(\s*"[^"]*"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)/.exec(spHtml) ??
      /SPG\.cerceve\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)/.exec(spHtml);
    let decodedUrl =
      cerMatch?.[1] && cerMatch[2]
        ? decodeSpgCerceve(cerMatch[1], cerMatch[2])
        : null;
    if (!decodedUrl) {
      const directMatch =
        /https?:\/\/fastplay\.[a-z]+\/stfplay\.php\?[^"'<>\s\\]+/i.exec(spHtml);
      if (directMatch?.[0]) {
        decodedUrl = directMatch[0].replace(/\\+/g, "");
      }
    }
    if (!decodedUrl) return [];
    fastplayReferer = spRes.url || fastplayUrl;
    fastplayUrl = decodedUrl;
  }

  const fpRes = await safeRequest(fastplayUrl, {
    timeoutMs: 12_000,
    headers: { Referer: fastplayReferer },
  });
  if (!fpRes || fpRes.status < 200 || fpRes.status >= 400) return [];

  const fpHtml = fpRes.text();
  const manMatch = /(?:src|stream)\s*:\s*"(\/manifests\/[^"]+)"/.exec(fpHtml);
  if (!manMatch?.[1]) return [];

  const manPath = decodeHtmlEntities(manMatch[1]);
  const fpOrigin = new URL(fastplayUrl).origin;
  const manifestUrl = manPath.startsWith("http") ? manPath : `${fpOrigin}${manPath}`;

  const subtitles: SubtitleTrack[] = [];
  const subBlock = /subtitles\s*:\s*(\[[\s\S]*?\])/.exec(fpHtml);
  if (subBlock?.[1]) {
    try {
      const items = JSON.parse(subBlock[1]) as FastplaySubtitle[];
      for (const item of items) {
        if (!item.file || !item.file.includes(".vtt")) continue;
        const lang = mapLangCode(item.lang);
        subtitles.push({
          id: lang,
          source: { kind: "url", url: item.file },
          lang,
          label: item.label ?? (lang === "en" ? "English" : "Türkçe"),
          format: "vtt",
          isDefault: lang === "tr",
        });
      }
    } catch {
      // Fallback to regex below.
    }
  }
  if (subtitles.length === 0) {
    const subRe =
      /"file"\s*:\s*"(https?:[^"]+\.vtt)"\s*,\s*"label"\s*:\s*"([^"]+)"\s*,\s*"lang"\s*:\s*"([^"]+)"/gi;
    let m: RegExpExecArray | null;
    while ((m = subRe.exec(fpHtml)) !== null) {
      if (!m[1]) continue;
      const lang = mapLangCode(m[3]);
      subtitles.push({
        id: lang,
        source: { kind: "url", url: m[1].replace(/\\\//g, "/") },
        lang,
        label: m[2] ?? (lang === "en" ? "English" : "Türkçe"),
        format: "vtt",
        isDefault: lang === "tr",
      });
    }
  }

  return [
    createStream({
      url: manifestUrl,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}FastPlay • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: {
        "User-Agent": EXOPLAYER_USER_AGENT,
        Referer: fpRes.url || fastplayUrl,
      },
      subtitles,
    }),
  ];
}
