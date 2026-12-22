// Extrage sezon/episod dintr-un nume de lansare — sursă unică, folosită de
// buildTorrentDisplayName (tmdb-title-lookup.ts, notificări), de urmărire, de
// wizard și de use-download.ts (media payload la descărcare). `episode: null`
// înseamnă pachet de sezon complet (numele conține doar "Sxx", fără "Exx") —
// distinct de un episod individual, ca să nu etichetăm greșit un pachet de sezon
// ca fiind un singur episod (FileList înlocuiește des episoadele individuale cu
// un pachet de sezon la câteva ore după ultimul episod lansat).
//
// `seasonEnd` apare doar la pachetele cu mai multe sezoane („S01-S03”), iar
// `episodeEnd` doar la fișierele cu mai multe episoade („S01E01E02”). `season`
// și `episode` rămân primele din interval.
export interface ParsedSeasonEpisode {
  season: number;
  episode: number | null;
  seasonEnd?: number;
  episodeEnd?: number;
}

// Doar forme în care al doilea număr are „E” în față: „E01-10bit” nu e interval.
const EPISODE_RE = /S(\d{2})E(\d{2})((?:[-.]?E\d{2}(?!\d))*)/i;
// „S01-S03”, sau „S01-03” urmat de separator (nu „S01-10bit”).
const SEASON_RANGE_RE = /S(\d{2})[ ._]?-[ ._]?(?:S(\d{2})(?![\dE])|(\d{2})(?=$|[ ._)\]]))/i;

export function parseSeasonEpisodeFromName(name: string): ParsedSeasonEpisode | null {
  const epMatch = name.match(EPISODE_RE);
  if (epMatch) {
    const season = parseInt(epMatch[1], 10);
    const episode = parseInt(epMatch[2], 10);
    const last = Number(epMatch[3].match(/\d{2}$/)?.[0] ?? episode);
    return last > episode ? { season, episode, episodeEnd: last } : { season, episode };
  }
  const range = name.match(SEASON_RANGE_RE);
  if (range) {
    const season = parseInt(range[1], 10);
    const last = parseInt(range[2] ?? range[3], 10);
    if (last > season) return { season, episode: null, seasonEnd: last };
  }
  const seasonMatch = name.match(/S(\d{2})(?!\d)/i);
  if (seasonMatch) return { season: parseInt(seasonMatch[1], 10), episode: null };
  return null;
}

function span(from: number, to: number | undefined): number[] {
  return Array.from({ length: Math.max(0, (to ?? from) - from) + 1 }, (_, i) => from + i);
}

// Sezoanele acoperite de un torrent (unul singur, în mod obișnuit).
export function seasonsOf(p: ParsedSeasonEpisode): number[] {
  return span(p.season, p.seasonEnd);
}

// Episoadele acoperite; gol la un pachet de sezon.
export function episodesOf(p: ParsedSeasonEpisode): number[] {
  return p.episode == null ? [] : span(p.episode, p.episodeEnd);
}

// Ce acoperă un rând din `media`: sezonul/episodul lui plus tot intervalul
// din numele torrentului, dacă rândul face parte din el.
export function coveredByRow(row: {
  season: number | null;
  episode: number | null;
  torrentName: string | null;
}): Array<{ season: number; episode: number | null }> {
  if (row.season == null) return [];
  const own = { season: row.season, episode: row.episode };
  const p = row.torrentName ? parseSeasonEpisodeFromName(row.torrentName) : null;
  if (!p) return [own];
  if (row.episode == null) {
    const seasons = seasonsOf(p);
    return seasons.includes(row.season)
      ? seasons.map((season) => ({ season, episode: null }))
      : [own];
  }
  const episodes = episodesOf(p);
  return p.season === row.season && episodes.includes(row.episode)
    ? episodes.map((episode) => ({ season: p.season, episode }))
    : [own];
}
