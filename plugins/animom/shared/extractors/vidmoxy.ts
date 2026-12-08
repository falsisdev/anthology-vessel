import type { StreamCandidate, SubtitleTrack } from "vessel";
import { EXOPLAYER_USER_AGENT, fetchText } from "../core/http.ts";
import { createStream } from "../core/quality.ts";
import {
  base64DecodeBinary,
  mapLangCode,
  normalizeUrl,
  prefixLabel,
  rot13,
} from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";

interface VidmoxyTrack {
  file?: string;
  language?: string;
  label?: string;
}

function decodeVidmoxy(encoded: string): string | null {
  const b64 = base64DecodeBinary(encoded);
  if (!b64) return null;
  const reversed = b64.split("").reverse().join("");
  return rot13(reversed);
}

export async function extractVidmoxy(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const url = normalizeUrl(rawUrl);
  const htmlText = await fetchText(url, {
    timeoutMs: 12_000,
    headers: { Referer: opts.referer ?? "https://www.hdfilmizle.vip/" },
  });
  if (!htmlText) return [];

  const eeMatch = /EE\.dd\s*\(\s*["']([^"']+)["']\s*\)/i.exec(htmlText);
  const streamUrl = eeMatch?.[1] ? decodeVidmoxy(eeMatch[1]) : null;
  if (!streamUrl || !streamUrl.startsWith("http")) return [];

  const origin = new URL(url).origin;
  const subtitles: SubtitleTrack[] = [];
  const tracksMatch = /tracks\s*:\s*(\[[\s\S]*?\])/.exec(htmlText);
  if (tracksMatch?.[1]) {
    try {
      const tracks = JSON.parse(tracksMatch[1]) as VidmoxyTrack[];
      for (const t of tracks) {
        if (!t.file || !t.file.includes(".vtt")) continue;
        const subUrl = t.file.startsWith("http")
          ? t.file
          : `${origin}${t.file.startsWith("/") ? "" : "/"}${t.file}`;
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
      label: `${prefixLabel(opts)}Vidmoxy • 1080p HLS`,
      audioType: opts.audioType,
      language: opts.language,
      headers: {
        "User-Agent": EXOPLAYER_USER_AGENT,
        Referer: `${origin}/`,
      },
      subtitles,
    }),
  ];
}
