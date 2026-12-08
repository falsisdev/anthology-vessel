export interface ParsedM3uChannelRecord {
  id: string;
  name: string;
  group: string;
  logo: string;
  tvgId?: string;
  lang: string;
  urls: string[];
  namedSources?: Array<{ name: string; url: string }>;
}

function parseExtInfAttr(line: string, attr: string): string {
  const re = new RegExp(`${attr}="([^"]*)"`, "i");
  return re.exec(line)?.[1]?.trim() ?? "";
}

function makeChannelId(name: string, tvgId: string): string {
  const cleaned = (tvgId || name)
    .toLowerCase()
    .replace(/\.tr$/i, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
  return cleaned || "kanal";
}

export function parseM3uRecords(
  rawM3u: string,
  opts?: { defaultLogo?: string; groupKeyFn?: (group: string) => string },
): ParsedM3uChannelRecord[] {
  const lines = rawM3u.split(/\r?\n/);
  const byKey = new Map<string, ParsedM3uChannelRecord>();
  const order: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (!line.startsWith("#EXTINF")) continue;

    let streamUrl = "";
    for (let j = i + 1; j < lines.length; j++) {
      const next = (lines[j] ?? "").trim();
      if (!next || next.startsWith("#")) {
        if (next.startsWith("#EXTINF")) break;
        continue;
      }
      streamUrl = next;
      i = j;
      break;
    }
    if (!streamUrl) continue;

    const commaIdx = line.lastIndexOf(",");
    const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "Kanal";
    const tvgName = parseExtInfAttr(line, "tvg-name") || title;
    const tvgId = parseExtInfAttr(line, "tvg-id") || undefined;
    const logo = parseExtInfAttr(line, "tvg-logo") || opts?.defaultLogo || "";
    const group = parseExtInfAttr(line, "group-title") || "Genel";
    const lang = parseExtInfAttr(line, "tvg-lang") || "tr";
    const backup = parseExtInfAttr(line, "tvg-backup");
    const backup2 = parseExtInfAttr(line, "tvg-backup2");
    const rawSrcs = parseExtInfAttr(line, "tvg-src");

    const id = makeChannelId(tvgName, tvgId ?? "");
    const groupKey = opts?.groupKeyFn ? opts.groupKeyFn(group) : group;
    const key = `${groupKey}:${id}`;

    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        id,
        name: title.replace(/\s+HD$/i, "").trim() || tvgName,
        group,
        logo,
        tvgId,
        lang,
        urls: [],
        namedSources: [],
      };
      byKey.set(key, entry);
      order.push(key);
    }

    if (!entry.urls.includes(streamUrl)) entry.urls.push(streamUrl);
    for (const rawBackup of [backup, backup2]) {
      if (!rawBackup) continue;
      for (const piece of rawBackup.split("|")) {
        const clean = piece.trim();
        if (clean && !entry.urls.includes(clean)) entry.urls.push(clean);
      }
    }

    if (rawSrcs) {
      const parts = rawSrcs.split("|");
      const sources = entry.namedSources ?? [];
      for (let pi = 0; pi + 1 < parts.length; pi += 2) {
        const sName = (parts[pi] ?? "").trim();
        const sUrl = (parts[pi + 1] ?? "").trim();
        if (sName && sUrl) {
          sources.push({ name: sName, url: sUrl });
        }
      }
      entry.namedSources = sources;
    }
  }

  return order
    .map((k) => byKey.get(k))
    .filter((v): v is ParsedM3uChannelRecord => Boolean(v));
}
