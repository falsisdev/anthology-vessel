import type { SubtitleTrack } from "vessel";
import type { ExtractorOpts } from "./vidmoly.ts";

export type { ExtractorOpts };

export function prefixLabel(opts: ExtractorOpts): string {
  return opts.sourceLabel ? `${opts.sourceLabel} • ` : "";
}

export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  return trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
}

export function mapLangCode(raw?: string): string {
  const lower = (raw ?? "tr").toLowerCase();
  if (lower === "tur" || lower === "tr" || lower.includes("turk")) return "tr";
  if (lower === "eng" || lower === "en" || lower.includes("eng")) return "en";
  return lower.slice(0, 2) || "tr";
}

export function base64DecodeBinary(input: string): string {
  const normalized = input.replace(/\\\//g, "/").trim();
  try {
    if (typeof atob === "function") return atob(normalized);
  } catch {
    // Ignore malformed base64.
  }
  return "";
}

export function rot13(input: string): string {
  return input.replace(/[a-zA-Z]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) {
      return String.fromCharCode(((code - 65 + 13) % 26) + 65);
    }
    if (code >= 97 && code <= 122) {
      return String.fromCharCode(((code - 97 + 13) % 26) + 97);
    }
    return ch;
  });
}

export function extractInlineVttSubtitles(
  htmlText: string,
  headers?: Record<string, string>,
): SubtitleTrack[] {
  const subs: SubtitleTrack[] = [];
  const seen = new Set<string>();
  const re = /https?:\/\/[^\s"'\\]+\.vtt(?:\?[^\s"'\\]*)?/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(htmlText)) !== null) {
    const uri = match[0];
    if (!uri || seen.has(uri) || /thumbnails|sprite/i.test(uri)) continue;
    seen.add(uri);
    const lang = /eng/i.test(uri) ? "en" : "tr";
    subs.push({
      id: lang,
      source: { kind: "url", url: uri, headers },
      lang,
      label: lang === "en" ? "English" : "Türkçe",
      format: "vtt",
      isDefault: lang === "tr",
    });
  }
  return subs;
}
