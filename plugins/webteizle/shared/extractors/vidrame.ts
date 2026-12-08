import type { StreamCandidate, SubtitleTrack } from "vessel";
import { EXOPLAYER_USER_AGENT, fetchText } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import { mapLangCode, normalizeUrl, prefixLabel } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface VidrameTrack {
  language?: string;
  label?: string;
  fx?: { d?: number[]; k?: string };
}

function decodeVidrameXor(data: number[], key: string): string | null {
  if (!data.length || !key) return null;
  let out = "";
  for (let i = 0; i < data.length; i++) {
    const byteVal = data[i];
    if (typeof byteVal !== "number") return null;
    out += String.fromCharCode(
      byteVal ^ key.charCodeAt(i % key.length) ^ ((i * 17 + 13) & 255),
    );
  }
  return out;
}

export async function extractVidrame(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const url = normalizeUrl(rawUrl);
  const htmlText = await fetchText(url, {
    timeoutMs: 12_000,
    headers: { Referer: opts.referer ?? "https://www.hdfilmizle.vip/" },
  });
  if (!htmlText) return [];

  let streamUrl: string | null = null;
  const srcMatch =
    /sources\s*:\s*\[\{\s*file\s*:\s*\(function[\s\S]*?\)\((\[[^\]]+\])\s*,\s*["']([^"']+)["']\)/i.exec(
      htmlText,
    ) ??
    /\(\s*(\[[0-9,\s]+\])\s*,\s*["']([a-zA-Z0-9]+)["']\s*\)/.exec(htmlText);

  if (srcMatch?.[1] && srcMatch[2]) {
    try {
      const bytes = JSON.parse(srcMatch[1]) as number[];
      streamUrl = decodeVidrameXor(bytes, srcMatch[2]);
    } catch {
      streamUrl = null;
    }
  }
  if (!streamUrl || !streamUrl.startsWith("http")) return [];

  const subtitles: SubtitleTrack[] = [];
  const tracksMatch = /configs\.tracks\s*=\s*(\[[\s\S]*?\]);/.exec(htmlText);
  if (tracksMatch?.[1]) {
    try {
      const tracks = JSON.parse(tracksMatch[1]) as VidrameTrack[];
      for (const t of tracks) {
        if (!t.fx?.d || !t.fx?.k) continue;
        const subUrl = decodeVidrameXor(t.fx.d, t.fx.k);
        if (!subUrl || !subUrl.startsWith("http")) continue;
        const lang = mapLangCode(t.language);
        subtitles.push({
          id: lang,
          source: { kind: "url", url: subUrl },
          lang,
          label: t.label ?? (lang === "en" ? "English" : "Türkçe"),
          format: "vtt",
          isDefault: lang === "tr",
        });
      }
    } catch {
      // Ignore malformed tracks payload.
    }
  }

  return [
    createStream({
      url: streamUrl,
      kind: "hls",
      quality: "1080p",
      label: `${prefixLabel(opts)}Vidrame • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: {
        "User-Agent": EXOPLAYER_USER_AGENT,
        Referer: "https://vidrame.pro/",
      },
      subtitles,
    }),
  ];
}
