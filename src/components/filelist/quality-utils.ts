import { episodesOf, parseSeasonEpisodeFromName, seasonsOf } from "@/lib/media/torrent-name-parse";
import type { FilelistTorrent } from "@/lib/filelist.functions";
import { isHdrReleaseName } from "@/lib/media/torrent-quality";
import type { QualitySet, SeasonGroup } from "./types";

// ---------------------------------------------------------------------------
// Detectare calitate torrent
// ---------------------------------------------------------------------------

export function detectQuality(name: string) {
  const n = name.toLowerCase();
  const is4k = /2160p|4k/.test(n);
  const isHdr = isHdrReleaseName(n);
  const is4kHdr = is4k && isHdr;
  const has1080p = /1080p/.test(n);
  const is1080pHdr = has1080p && isHdr;
  const is720p = /720p/.test(n);
  // Fiecare calitate e exclusivă: „1080p" înseamnă 1080p SDR, exact cum „4K"
  // însemna deja 4K fără HDR. Altfel o lansare HDR ar apărea în ambele
  // categorii, iar alegerea „1080p" ți-ar aduce un fișier HDR.
  return {
    is720p,
    is1080p: has1080p && !is1080pHdr,
    is1080pHdr,
    is4k: is4k && !is4kHdr,
    is4kHdr,
  };
}

export function emptyQualitySet(): QualitySet {
  return { t720: [], t1080: [], t1080Hdr: [], t4k: [], t4kHdr: [] };
}

export function groupTorrentsBySeasonEpisode(torrents: FilelistTorrent[]): SeasonGroup[] {
  const seasonMap = new Map<number, SeasonGroup>();

  for (const t of torrents) {
    const parsed = parseSeasonEpisodeFromName(t.name);
    if (!parsed) continue;
    const q = detectQuality(t.name);
    const addTo = (set: QualitySet) => {
      if (q.is720p) set.t720.push(t);
      if (q.is1080p) set.t1080.push(t);
      if (q.is1080pHdr) set.t1080Hdr.push(t);
      if (q.is4k) set.t4k.push(t);
      if (q.is4kHdr) set.t4kHdr.push(t);
    };

    // Un pachet cu mai multe sezoane apare la fiecare; un fișier cu mai multe
    // episoade, la fiecare episod.
    for (const seasonNum of seasonsOf(parsed)) {
      if (seasonNum === 0) continue;
      let group = seasonMap.get(seasonNum);
      if (!group) {
        group = { seasonNum, byQuality: emptyQualitySet(), episodes: new Map() };
        seasonMap.set(seasonNum, group);
      }
      if (parsed.episode == null) {
        addTo(group.byQuality);
        continue;
      }
      for (const epNum of episodesOf(parsed)) {
        let ep = group.episodes.get(epNum);
        if (!ep) {
          ep = emptyQualitySet();
          group.episodes.set(epNum, ep);
        }
        addTo(ep);
      }
    }
  }

  return Array.from(seasonMap.values()).sort((a, b) => a.seasonNum - b.seasonNum);
}
