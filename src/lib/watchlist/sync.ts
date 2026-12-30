// ---------------------------------------------------------------------------
// Copiază în DB watchlist-urile Plex și ce s-a vizionat din ele (sarcina
// Watcher „watchlist”). Vizionările doar se adună: o sursă care nu răspunde
// într-o rulare nu șterge ce se știa. La fel, o listă necitită rămâne cum era.
// ---------------------------------------------------------------------------

import { getDb } from "../db";
import { findRomanianAkaTitle } from "../tmdb/tmdb-title-lookup";
import { tmdbFetch } from "../tmdb/tmdb-client";
import { hasRomanianTitle, secondaryTitle } from "../media/title-label";
import * as plex from "./plex-community";
import {
  airedEpisodeCount,
  episodeKey,
  matchLocalViews,
  type KnownItem,
  type LocalView,
} from "./state";

// Sursele, separat de logică, ca testele să le înlocuiască.
export interface SyncSources {
  people: typeof plex.fetchPeople;
  watchlist: typeof plex.fetchWatchlist;
  history: typeof plex.fetchWatchHistory;
  addedDates: typeof plex.fetchAddedDates;
  details: (itemId: string, mediaType: "movie" | "tv") => Promise<ItemDetails>;
  localViews: (people: plex.PlexPerson[], items: KnownItem[]) => Promise<LocalMark[]>;
}

export interface ItemDetails {
  tmdbId: number | null;
  imdbId: string | null;
  episodeCount: number | null;
  title: string | null;
  originalTitle: string | null;
  secondaryTitle: string | null;
  posterPath: string | null;
}

interface LocalMark {
  uuid: string;
  itemId: string;
  ep: string;
}

interface TmdbDetail {
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  original_language?: string;
  poster_path?: string | null;
  // Doar la seriale.
  seasons?: Array<{ season_number: number; episode_count: number }>;
  last_episode_to_air?: { season_number: number; episode_number: number } | null;
}

async function fetchDetails(itemId: string, mediaType: "movie" | "tv"): Promise<ItemDetails> {
  const meta = await plex.fetchDiscoverMeta(itemId);
  const empty = { title: null, originalTitle: null, secondaryTitle: null, posterPath: null };
  if (!meta.tmdbId) return { ...meta, ...empty, episodeCount: null };
  const path = `/${mediaType}/${meta.tmdbId}`;
  const [ro, en] = await Promise.all([
    tmdbFetch<TmdbDetail>(`${path}?language=ro-RO`),
    tmdbFetch<TmdbDetail>(`${path}?language=en-US`),
  ]);
  const roName = (ro.title ?? ro.name)?.trim() || "";
  const english = (en.title ?? en.name)?.trim() || null;
  const original = (ro.original_title ?? ro.original_name)?.trim() || roName;
  const title = hasRomanianTitle(roName, original, ro.original_language)
    ? roName
    : (await findRomanianAkaTitle(mediaType, meta.tmdbId)) || english || original;
  return {
    ...meta,
    episodeCount:
      mediaType === "tv" ? airedEpisodeCount(ro.seasons ?? [], ro.last_episode_to_air) : null,
    title: title || null,
    originalTitle: original || null,
    secondaryTitle: secondaryTitle(title, original, english),
    posterPath: ro.poster_path ?? en.poster_path ?? null,
  };
}

// Vizionările de pe serverul propriu — mai proaspete decât istoricul din cont.
async function fetchLocalViews(people: plex.PlexPerson[], items: KnownItem[]) {
  const { getAllPlexHistoryEntries, getPlexHistoryName } = await import("../services/plex");
  const { matchPlexAccount } = await import("../auth/plex-users.server");
  const { discoverPlexUrl } = await import("../services/plex-shared");
  const { fetchJson } = await import("../services/shared");
  const entries = await getAllPlexHistoryEntries();
  const token = process.env.PLEX_TOKEN;
  if (!token || entries.length === 0) return [];

  // ratingKey → ID Plex global, al serialului la episoade.
  const guids = new Map<string, string>();
  const { url } = await discoverPlexUrl(token, process.env.PLEX_URL);
  const keys = [...new Set(entries.flatMap((e) => (e.ratingKey ? [e.ratingKey] : [])))];
  for (let i = 0; i < keys.length; i += 100) {
    try {
      const json = await fetchJson<{
        MediaContainer?: {
          Metadata?: Array<{ ratingKey: string; guid?: string; grandparentGuid?: string }>;
        };
      }>(
        `${url}/library/metadata/${keys.slice(i, i + 100).join(",")}`,
        { headers: { Accept: "application/json", "X-Plex-Token": token } },
        15000,
      );
      for (const m of json.MediaContainer?.Metadata ?? []) {
        const id = (m.grandparentGuid ?? m.guid)?.split("/").pop();
        if (id) guids.set(String(m.ratingKey), id);
      }
    } catch {
      // Lot doar cu titluri șterse (404): rămâne potrivirea după nume.
    }
  }

  const marks: LocalMark[] = [];
  for (const person of people) {
    // Contul 1 = proprietarul serverului.
    let accountId = 1;
    if (!person.isOwner) {
      const account = await matchPlexAccount(person.username, "");
      if (!account || account === "unavailable") continue;
      accountId = account.id;
    }
    const name = await getPlexHistoryName(accountId, person.username);
    const views: LocalView[] = entries.filter((e) => e.user === name);
    for (const m of matchLocalViews(views, items, guids)) marks.push({ uuid: person.uuid, ...m });
  }
  return marks;
}

const defaultSources: SyncSources = {
  people: plex.fetchPeople,
  watchlist: plex.fetchWatchlist,
  history: plex.fetchWatchHistory,
  addedDates: plex.fetchAddedDates,
  details: fetchDetails,
  localViews: fetchLocalViews,
};

function transaction(fn: () => void): void {
  const db = getDb();
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export async function syncWatchlists(
  sources: SyncSources = defaultSources,
): Promise<{ summary: string | null; error?: string }> {
  const db = getDb();
  const people = await sources.people();
  const countItems = () =>
    (db.prepare("SELECT COUNT(DISTINCT item_id) n FROM watchlist_entries").get() as { n: number })
      .n;
  const before = countItems();
  const failed: string[] = [];

  const upsertUser = db.prepare(
    `INSERT INTO watchlist_users (uuid, username, name) VALUES (?, ?, ?)
     ON CONFLICT(uuid) DO UPDATE SET username = excluded.username, name = excluded.name`,
  );
  const upsertItem = db.prepare(
    `INSERT INTO watchlist_items (item_id, media_type, plex_title, year) VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET plex_title = excluded.plex_title, year = excluded.year`,
  );
  const insertMark = db.prepare(
    "INSERT OR IGNORE INTO watchlist_watched (user_uuid, item_id, ep) VALUES (?, ?, ?)",
  );

  let added = 0;
  for (const p of people) {
    upsertUser.run(p.uuid, p.username, p.name);
    try {
      const nodes = (await sources.watchlist(p.uuid)).filter(
        (n) => n.type === "MOVIE" || n.type === "SHOW",
      );
      transaction(() => {
        const known = new Set(
          (
            db
              .prepare("SELECT item_id FROM watchlist_entries WHERE user_uuid = ?")
              .all(p.uuid) as Array<{ item_id: string }>
          ).map((r) => r.item_id),
        );
        const firstRead = !(
          db.prepare("SELECT synced_at FROM watchlist_users WHERE uuid = ?").get(p.uuid) as {
            synced_at: string | null;
          }
        ).synced_at;
        for (const n of nodes) {
          upsertItem.run(n.id, n.type === "MOVIE" ? "movie" : "tv", n.title, n.year);
          if (!known.delete(n.id)) {
            // La prima citire nu se știe de când e în listă.
            db.prepare(
              "INSERT OR IGNORE INTO watchlist_entries (user_uuid, item_id, added_at) VALUES (?, ?, ?)",
            ).run(p.uuid, n.id, firstRead ? null : new Date().toISOString());
            added++;
          }
        }
        for (const gone of known) {
          db.prepare("DELETE FROM watchlist_entries WHERE user_uuid = ? AND item_id = ?").run(
            p.uuid,
            gone,
          );
        }
        db.prepare(
          "UPDATE watchlist_users SET private = 0, synced_at = datetime('now') WHERE uuid = ?",
        ).run(p.uuid);
      });
    } catch (e) {
      // Lista privată e alegerea omului, nu o eroare a rulării.
      if (/privacy/i.test(String(e))) {
        db.prepare("UPDATE watchlist_users SET private = 1 WHERE uuid = ?").run(p.uuid);
      } else {
        failed.push(p.username);
        console.warn(`[watchlist] lista lui ${p.username} nu s-a citit:`, e);
      }
    }
  }

  // Cine nu mai e prieten dispare.
  const current = new Set(people.map((p) => p.uuid));
  for (const { uuid } of db.prepare("SELECT uuid FROM watchlist_users").all() as Array<{
    uuid: string;
  }>) {
    if (current.has(uuid)) continue;
    for (const t of ["watchlist_entries", "watchlist_watched"]) {
      db.prepare(`DELETE FROM ${t} WHERE user_uuid = ?`).run(uuid);
    }
    db.prepare("DELETE FROM watchlist_users WHERE uuid = ?").run(uuid);
  }

  try {
    const update = db.prepare(
      `UPDATE watchlist_entries SET added_at = ?1 WHERE item_id = ?2
         AND user_uuid = (SELECT uuid FROM watchlist_users WHERE username = ?3)`,
    );
    for (const d of (await sources.addedDates()).reverse())
      update.run(d.date, d.itemId, d.username);
  } catch (e) {
    console.warn("[watchlist] datele adăugării nu s-au citit:", e);
  }

  // Detalii: o dată per titlu. Zilnic se recer serialele (numărul de episoade
  // se schimbă) și filmele rămase fără ID sau poster (des la cele noi).
  const due = db
    .prepare(
      `SELECT item_id, media_type FROM watchlist_items
        WHERE item_id IN (SELECT item_id FROM watchlist_entries)
          AND (details_at IS NULL
               OR (details_at < datetime('now', '-1 day')
                   AND (media_type = 'tv' OR tmdb_id IS NULL OR imdb_id IS NULL
                        OR poster_path IS NULL)))`,
    )
    .all() as Array<{ item_id: string; media_type: "movie" | "tv" }>;
  const saveDetails = db.prepare(
    `UPDATE watchlist_items SET tmdb_id = ?, imdb_id = ?, episode_count = ?, title = ?,
       original_title = ?, secondary_title = ?, poster_path = ?, details_at = datetime('now')
      WHERE item_id = ?`,
  );
  let missing = 0;
  for (let i = 0; i < due.length; i += 6) {
    await Promise.all(
      due.slice(i, i + 6).map(async (row) => {
        try {
          const d = await sources.details(row.item_id, row.media_type);
          saveDetails.run(
            d.tmdbId,
            d.imdbId,
            d.episodeCount,
            d.title,
            d.originalTitle,
            d.secondaryTitle,
            d.posterPath,
            row.item_id,
          );
        } catch {
          missing++;
        }
      }),
    );
  }

  // Vizionările: istoricul din cont, apoi cel de pe server.
  const listed = db.prepare("SELECT 1 FROM watchlist_entries WHERE user_uuid = ? LIMIT 1");
  for (const p of people) {
    if (!listed.get(p.uuid)) continue;
    try {
      const nodes = await sources.history(p.uuid);
      transaction(() => {
        for (const { metadataItem: m } of nodes) {
          if (!m) continue;
          if (m.type === "MOVIE") insertMark.run(p.uuid, m.id, "");
          else if (m.type === "EPISODE" && m.grandparent) {
            const ep = episodeKey(m.parent?.index, m.index);
            if (ep) insertMark.run(p.uuid, m.grandparent.id, ep);
          }
        }
      });
    } catch (e) {
      if (!/privacy/i.test(String(e))) {
        console.warn(`[watchlist] istoricul lui ${p.username} nu s-a citit:`, e);
      }
    }
  }

  const items: KnownItem[] = (
    db
      .prepare(
        "SELECT item_id, media_type, plex_title, title, original_title, year FROM watchlist_items",
      )
      .all() as Array<{
      item_id: string;
      media_type: "movie" | "tv";
      plex_title: string;
      title: string | null;
      original_title: string | null;
      year: number | null;
    }>
  ).map((r) => ({
    itemId: r.item_id,
    mediaType: r.media_type,
    titles: [r.plex_title, r.title, r.original_title],
    year: r.year,
  }));
  try {
    const marks = await sources.localViews(people, items);
    transaction(() => {
      for (const m of marks) insertMark.run(m.uuid, m.itemId, m.ep);
    });
  } catch (e) {
    console.warn("[watchlist] istoricul serverului nu s-a citit:", e);
  }

  const after = countItems();
  const summary = added || after !== before ? `${after} titluri · ${added} adăugări` : null;
  const errors = [
    failed.length ? `liste necitite: ${failed.join(", ")}` : "",
    missing ? `${missing} titluri fără detalii` : "",
  ].filter(Boolean);
  return errors.length ? { summary, error: errors.join("; ") } : { summary };
}
