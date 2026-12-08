import type { StreamCandidate } from "vessel";
import { extractAnizmPlayer } from "./anizmplayer.ts";
import { extractBysezo } from "./bysezo.ts";
import { extractCloseLoad } from "./closeload.ts";
import { extractDailymotion } from "./dailymotion.ts";
import { extractFastplay } from "./fastplay.ts";
import { extractHdPlayerSystem, extractVidpapi } from "./hdplayersystem.ts";
import { normalizeUrl } from "./host-utils.ts";
import type { ExtractorOpts } from "./host-utils.ts";
import { extractMailRu } from "./mailru.ts";
import { extractMp4Upload } from "./mp4upload.ts";
import { extractOkRu } from "./okru.ts";
import { extractPilavyer } from "./pilavyer.ts";
import { extractRumble } from "./rumble.ts";
import { extractSibnet } from "./sibnet.ts";
import { extractTauVideo } from "./tauvideo.ts";
import { extractVidmoly } from "./vidmoly.ts";
import { extractVidmoxy } from "./vidmoxy.ts";
import { extractVidrame } from "./vidrame.ts";
import { extractYourUpload } from "./yourupload.ts";
import { resolveYouTubeInnertube } from "./youtube.ts";

export {
  extractAnizmPlayer,
  extractDailymotion,
  extractFastplay,
  extractHdPlayerSystem,
  extractMailRu,
  extractMp4Upload,
  extractRumble,
  extractTauVideo,
  extractVidmoxy,
  extractVidpapi,
  extractVidrame,
  extractYourUpload,
};
export type { ExtractorOpts };

export async function extractByEmbedUrl(
  rawUrl: string,
  opts: ExtractorOpts = {},
): Promise<StreamCandidate[]> {
  const url = normalizeUrl(rawUrl);
  const lower = url.toLowerCase();

  if (lower.includes("vidmoly.")) return extractVidmoly(url, opts);
  if (lower.includes("ok.ru") || lower.includes("odnoklassniki.ru")) {
    return extractOkRu(url, opts);
  }
  if (lower.includes("sibnet.ru")) return extractSibnet(url, opts);
  if (lower.includes("closeload")) {
    const res = await extractCloseLoad(
      url,
      opts.referer ?? "https://www.hdfilmcehennemi.nl/",
      opts.sourceLabel,
    );
    return res.streams;
  }
  if (lower.includes("pilavyer")) {
    const res = await extractPilavyer({
      playerUrl: url,
      referer: opts.referer ?? url,
      sourceLabel: opts.sourceLabel ?? "Pilavyer",
    });
    return res.streams;
  }
  if (lower.includes("tau-video.xyz")) return extractTauVideo(url, opts);
  if (lower.includes("anizmplayer.com") || lower.includes("asyaanimeleri.pw/video/")) {
    return extractAnizmPlayer(url, opts);
  }
  if (lower.includes("hdplayersystem.com")) return extractHdPlayerSystem(url, opts);
  if (lower.includes("vidpapi.")) return extractVidpapi(url, opts);
  if (lower.includes("vidrame.")) return extractVidrame(url, opts);
  if (lower.includes("vidmoxy.")) return extractVidmoxy(url, opts);
  if (lower.includes("fastplay.") || lower.includes("setplay.")) {
    return extractFastplay(url, opts);
  }
  if (lower.includes("bysezo") || lower.includes("filemoon.") || lower.includes("n1mwq.org")) {
    return extractBysezo(url, opts);
  }
  if (lower.includes("dailymotion.com") || lower.includes("daily.php")) {
    return extractDailymotion(url, opts);
  }
  if (lower.includes("mail.ru")) return extractMailRu(url, opts);
  if (lower.includes("rumble.com")) return extractRumble(url, opts);
  if (lower.includes("yourupload.com")) return extractYourUpload(url, opts);
  if (lower.includes("mp4upload.com")) return extractMp4Upload(url, opts);
  if (lower.includes("youtube.com") || lower.includes("youtu.be")) {
    const resolved = await resolveYouTubeInnertube(url, opts.sourceLabel);
    return resolved?.streams ?? [];
  }

  return [];
}
