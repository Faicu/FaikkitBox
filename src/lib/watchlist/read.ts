// Lista pentru tabul Wishlist, doar din DB. Server-only.

import { getDb } from "../db";
import { getImdbRatings } from "../imdb/imdb-ratings";
import { secondaryTitle } from "../media/title-label";
import { applyLibraryTitles } from "../tmdb/discover-library-titles";
import { watchState } from "./state";
import type { WishlistItem, WishlistResult, WishlistWanter } from "./watchlist.functions";

export function readWishlist(): WishlistResult {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.*, u.uuid, u.name,
              (SELECT COUNT(*) FROM watchlist_watched w
                WHERE w.user_uuid = e.user_uuid AND w.item_id = e.item_id) AS seen,
              e.added_at
         FROM watchlist_entries e
         JOIN watchlist_items i ON i.item_id = e.item_id
         JOIN watchlist_users u ON u.uuid = e.user_uuid
        ORDER BY e.added_at IS NULL, e.added_at DESC, u.name`,
    )
    .all() as Array<{
    item_id: string;
    media_type: "movie" | "tv";
    plex_title: string;
    year: number | null;
    tmdb_id: number | null;
    imdb_id: string | null;
    title: string | null;
    original_title: string | null;
    secondary_title: string | null;
    poster_path: string | null;
    episode_count: number | null;
    uuid: string;
    name: string;
    seen: number;
    added_at: string | null;
  }>;

  const movieOwned = db.prepare(
    `SELECT 1 FROM media WHERE media_type = 'movie' AND tmdb_id = ?
        AND (completed_at IS NOT NULL OR plex_rating_key IS NOT NULL)`,
  );
  const showOwned = db.prepare(
    `SELECT 1 FROM media p JOIN media c ON c.parent_id = p.id
      WHERE p.media_type = 'tv_show' AND p.tmdb_id = ?
        AND (c.completed_at IS NOT NULL OR c.plex_rating_key IS NOT NULL)`,
  );
  const ratings = getImdbRatings(rows.flatMap((r) => (r.imdb_id ? [r.imdb_id] : [])));

  // Ordinea rândurilor = ordinea cardurilor (cea mai nouă adăugare prima).
  const items = new Map<string, WishlistItem>();
  for (const r of rows) {
    let item = items.get(r.item_id);
    if (!item) {
      const title = r.title ?? r.plex_title;
      const rating = r.imdb_id ? ratings.get(r.imdb_id) : undefined;
      item = {
        key: r.item_id,
        id: r.tmdb_id ?? 0,
        mediaType: r.media_type,
        title,
        secondaryTitle: r.secondary_title ?? secondaryTitle(title, r.original_title, null),
        year: r.year ? String(r.year) : null,
        posterUrl: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : null,
        imdbRating: rating?.rating ?? null,
        imdbVotes: rating?.votes ?? null,
        owned: !!r.tmdb_id && !!(r.media_type === "movie" ? movieOwned : showOwned).get(r.tmdb_id),
        episodeCount: r.episode_count,
        wanters: [],
      };
      items.set(r.item_id, item);
    }
    const wanter: WishlistWanter = {
      id: r.uuid,
      name: r.name,
      state: watchState(r.media_type, r.seen, r.episode_count),
      episodesSeen: r.seen,
      addedAt: r.added_at,
    };
    item.wanters.push(wanter);
  }

  const meta = db
    .prepare(`SELECT MAX(synced_at) AS synced_at, SUM(private) AS hidden FROM watchlist_users`)
    .get() as { synced_at: string | null; hidden: number | null };

  return {
    items: applyLibraryTitles([...items.values()]),
    syncedAt: meta.synced_at,
    privateLists: meta.hidden ?? 0,
  };
}
