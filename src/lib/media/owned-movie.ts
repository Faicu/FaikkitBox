// Versiunile unui film pe care aplicația le are deja (descărcate sau în curs).

import { getDb } from "../db";
import { versionQuality } from "./torrent-quality";

export interface OwnedMovieVersion {
  quality: string;
  sizeBytes: number;
  // false = încă în descărcare sau în procesare.
  linked: boolean;
  // Fișierul e pe disc (descărcat sau deja în Plex).
  done: boolean;
}

export function ownedMovieVersions(by: { tmdbId: number } | { imdbId: string }) {
  const column = "tmdbId" in by ? "tmdb_id" : "imdb_id";
  const rows = getDb()
    .prepare(
      `SELECT quality, torrent_name, size, plex_rating_key, completed_at FROM media
        WHERE media_type = 'movie' AND ${column} = ?
          AND (torrent_hash IS NOT NULL OR plex_rating_key IS NOT NULL)`,
    )
    .all("tmdbId" in by ? by.tmdbId : by.imdbId) as unknown as Array<{
    quality: string | null;
    torrent_name: string | null;
    size: number | null;
    plex_rating_key: string | null;
    completed_at: string | null;
  }>;
  return rows.map((r): OwnedMovieVersion => ({
    quality: versionQuality(r),
    sizeBytes: r.size ?? 0,
    linked: !!r.plex_rating_key,
    done: !!r.plex_rating_key || !!r.completed_at,
  }));
}

export const ownedMovieQualities = (tmdbId: number): string[] => [
  ...new Set(ownedMovieVersions({ tmdbId }).map((v) => v.quality)),
];
