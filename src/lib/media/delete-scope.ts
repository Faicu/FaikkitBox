// Ce cuprinde ștergerea unui episod: se șterge torrentul întreg, deci la un
// pachet, tot pachetul. Folosit și din client.

import { coveredByRow, parseSeasonEpisodeFromName } from "./torrent-name-parse";
import { mediaLabel } from "./title-label";

export type DeleteScope =
  // `episodes` null: pachetul încă nu s-a desfăcut de tot, numărul nu se știe.
  | { kind: "pack"; seasons: number[]; episodes: number | null }
  | { kind: "episodes"; season: number; episodes: number[] };

// `rows` = toate rândurile din `media` cu hash-ul torrentului. `is_season_pack`
// nu ajunge: rândurile desfăcute din pachet îl au 0.
export function deleteScopeOf(
  rows: Array<{ season: number | null; episode: number | null; torrent_name: string | null }>,
): DeleteScope | null {
  const own = rows.flatMap((r) =>
    r.season != null && r.episode != null ? [{ season: r.season, episode: r.episode }] : [],
  );
  const placeholder = rows.find((r) => r.season != null && r.episode == null);
  const name = rows.find((r) => r.torrent_name)?.torrent_name;
  const parsed = name ? parseSeasonEpisodeFromName(name) : null;
  const count = new Set(own.map((r) => `${r.season}:${r.episode}`)).size;
  const isPack = !!placeholder || (parsed ? parsed.episode === null : count > 1);
  if (!isPack) {
    if (own.length === 0) return null;
    return {
      kind: "episodes",
      season: own[0].season,
      episodes: [...new Set(own.map((r) => r.episode))].sort((a, b) => a - b),
    };
  }
  const seasons = new Set(own.map((r) => r.season));
  if (placeholder) {
    const covered = coveredByRow({
      season: placeholder.season,
      episode: null,
      torrentName: placeholder.torrent_name,
    });
    for (const c of covered) seasons.add(c.season);
  }
  if (seasons.size === 0) return null;
  return {
    kind: "pack",
    seasons: [...seasons].sort((a, b) => a - b),
    episodes: placeholder ? null : count,
  };
}

const range = (n: number[]) => (n.length > 1 ? `${n[0]}–${n[n.length - 1]}` : `${n[0]}`);

// „18 episoade”, dar „28 de episoade”.
const needsDe = (n: number) => n % 100 === 0 || n % 100 >= 20;

export function deleteScopeTexts(scope: DeleteScope, show: string) {
  const many = scope.kind === "pack" ? scope.seasons.length > 1 : scope.episodes.length > 1;
  const count =
    scope.kind === "pack" && scope.episodes != null
      ? scope.episodes === 1
        ? "1 episod"
        : `${scope.episodes}${needsDe(scope.episodes) ? " de" : ""} episoade`
      : null;

  if (scope.kind === "episodes") {
    const what = many ? `episoadele ${range(scope.episodes)}` : "episodul";
    const code = mediaLabel({ title: show, season: scope.season, episode: scope.episodes[0] });
    return {
      what,
      button: what,
      heading: many ? "episoade" : "episod",
      name: many ? `${code}–E${String(scope.episodes.at(-1)).padStart(2, "0")}` : code,
      subject: many ? "Episoadele" : "Episodul",
      plural: many,
      includes: many ? `Cuprinde ${what}.` : "Doar acest episod.",
      deleteBody: `Se ${many ? `șterg doar ${what}` : "șterge doar acest episod"} din qBittorrent și de pe disc, apoi se rescanează Plex.`,
      cancelBody: `Anulezi descărcarea? Torrentul și fișierele descărcate parțial ${many ? `(${what})` : "ale acestui episod"} se șterg din qBittorrent și de pe disc.`,
      done: many ? "Episoade șterse" : "Episod șters",
    };
  }

  const seasons = range(scope.seasons);
  const what = many ? `sezoanele ${seasons}` : `sezonul ${seasons}`;
  const rest = "Celelalte sezoane rămân.";
  return {
    what,
    button: count ? `${what} (${count})` : what,
    heading: many ? "sezoane" : "sezon",
    name: many
      ? `${show} — Sezoanele ${seasons}`
      : mediaLabel({ title: show, season: scope.seasons[0] }),
    subject: many ? "Sezoanele" : "Sezonul",
    plural: many,
    includes: `Cuprinde ${what}${count ? ` (${count})` : ""}.`,
    deleteBody: `E un singur pachet, deci se șterge tot ${many ? "ce conține: " : ""}${what}${count ? ` (${count})` : ""}, din qBittorrent și de pe disc, apoi se rescanează Plex. ${rest}`,
    cancelBody: `Anulezi descărcarea? E un singur pachet, deci se anulează tot ${many ? "ce conține: " : ""}${what}; torrentul și fișierele descărcate parțial se șterg din qBittorrent și de pe disc. ${rest}`,
    done: many ? `Sezoanele ${seasons} șterse` : `Sezonul ${seasons} șters`,
  };
}
