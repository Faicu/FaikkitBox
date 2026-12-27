// ---------------------------------------------------------------------------
// Ștergerea programată a unui titlu. Filelist socotește hit and run un torrent
// șters în primele DELETE_DELAY_HOURS de la finalizarea descărcării, deci
// cererea făcută până atunci se amână: termenul se scrie pe rândurile
// torrentului, iar sarcina „Ștergeri programate” o execută atunci. Cerută cât
// încă se descarcă, ștergerea așteaptă finalizarea (delete_scheduled_at NULL,
// completat de markMediaCompleted). Până la termen oricine poate renunța,
// devenind proprietarul titlului. Totul în DB: un restart nu pierde ștergerea.
// ---------------------------------------------------------------------------

import { sqliteUtcMs } from "../format";
import { getDb } from "../db";
import { torrentVersionLabel } from "./torrent-display";

export const DELETE_DELAY_HOURS = 48;

// null = ștergerea se face pe loc; `until` = termenul (SQLite, UTC), sau null
// cât torrentul încă se descarcă. MIN pe hash: un pachet de sezon se șterge întreg.
export type DeleteDelay = { until: string | null } | null;

export function deleteDelay(torrentHash: string, nowMs = Date.now()): DeleteDelay {
  const row = getDb()
    .prepare(
      `SELECT COUNT(completed_at) AS done,
              datetime(MIN(completed_at), '+${DELETE_DELAY_HOURS} hours') AS until
         FROM media WHERE torrent_hash = ?`,
    )
    .get(torrentHash) as { done: number; until: string | null } | undefined;
  if (!row) return null;
  if (!row.done) return { until: null };
  return row.until && sqliteUtcMs(row.until) > nowMs ? { until: row.until } : null;
}

export interface ScheduledDeletion {
  // Formatul SQLite, UTC; null = așteaptă finalizarea descărcării.
  at: string | null;
  byUserId: number | null;
}

export function scheduledDeletion(torrentHash: string): ScheduledDeletion | null {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n, MIN(delete_scheduled_at) AS at, MIN(delete_scheduled_by) AS by
         FROM media WHERE torrent_hash = ? AND delete_requested_at IS NOT NULL`,
    )
    .get(torrentHash) as { n: number; at: string | null; by: number | null } | undefined;
  return row?.n ? { at: row.at, byUserId: row.by } : null;
}

export function scheduleDeletion(
  torrentHash: string,
  at: string | null,
  byUserId: number | null,
): ScheduledDeletion {
  const existing = scheduledDeletion(torrentHash);
  if (existing) return existing;
  getDb()
    .prepare(
      `UPDATE media SET delete_requested_at = datetime('now'), delete_scheduled_at = ?,
              delete_scheduled_by = ?
        WHERE torrent_hash = ?`,
    )
    .run(at, byUserId, torrentHash);
  return { at, byUserId };
}

// Renunțarea: golește programarea și îl face pe cel care a renunțat
// proprietarul titlului. false = nimic programat (deja șters sau anulat).
export function cancelScheduledDeletion(torrentHash: string, byUserId: number | null): boolean {
  const db = getDb();
  const res = db
    .prepare(
      `UPDATE media SET delete_requested_at = NULL, delete_scheduled_at = NULL,
              delete_scheduled_by = NULL,
              requested_by_user_id = COALESCE(?, requested_by_user_id)
        WHERE torrent_hash = ? AND delete_requested_at IS NOT NULL`,
    )
    .run(byUserId, torrentHash);
  return Number(res.changes) > 0;
}

// Termenul celei mai apropiate ștergeri (ms), sau null — ora sarcinii.
export function nextScheduledDeletionAt(): number | null {
  const row = getDb()
    .prepare(
      `SELECT MIN(at) AS at FROM (
         SELECT delete_scheduled_at AS at FROM media
          WHERE delete_scheduled_at IS NOT NULL AND torrent_hash IS NOT NULL
         UNION ALL SELECT delete_after FROM replaced_torrents)`,
    )
    .get() as { at: string | null } | undefined;
  return row?.at ? sqliteUtcMs(row.at) : null;
}

// Torrentele cu termenul de ștergere atins — câte unul, cu primul lui rând.
export function listDueDeletions(
  nowMs = Date.now(),
): Array<{ torrentHash: string; mediaId: number; byUserId: number | null }> {
  const now = new Date(nowMs).toISOString().slice(0, 19).replace("T", " ");
  return getDb()
    .prepare(
      `SELECT torrent_hash AS torrentHash, MIN(id) AS mediaId,
              MIN(delete_scheduled_by) AS byUserId
         FROM media
        WHERE delete_scheduled_at IS NOT NULL AND delete_scheduled_at <= ?
          AND torrent_hash IS NOT NULL
        GROUP BY torrent_hash`,
    )
    .all(now) as unknown as Array<{
    torrentHash: string;
    mediaId: number;
    byUserId: number | null;
  }>;
}

const sqliteTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// Se cheamă cât torrentul mai are rândul lui: termenul se citește din el.
export function queueReplacedTorrent(
  torrentHash: string,
  label: string,
  showId: number | null,
  nowMs = Date.now(),
) {
  const delay = deleteDelay(torrentHash, nowMs);
  const after = !delay
    ? sqliteTime(nowMs)
    : (delay.until ?? sqliteTime(nowMs + DELETE_DELAY_HOURS * 3600_000));
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO replaced_torrents (torrent_hash, label, delete_after, show_id)
       VALUES (?, ?, ?, ?)`,
    )
    .run(torrentHash, label, after, showId);
  return after;
}

// Toate torrentele înlocuite; `due` = fereastra de hit and run a trecut.
export function listReplacedTorrents(
  nowMs = Date.now(),
): Array<{ torrentHash: string; label: string; due: boolean }> {
  const rows = getDb()
    .prepare(
      `SELECT torrent_hash AS torrentHash, label, delete_after <= ? AS due FROM replaced_torrents`,
    )
    .all(sqliteTime(nowMs)) as unknown as Array<{
    torrentHash: string;
    label: string;
    due: number;
  }>;
  return rows.map((r) => ({ ...r, due: !!r.due }));
}

export interface ReplacedTorrent {
  torrentHash: string;
  label: string;
  // Formatul SQLite, UTC.
  deleteAfter: string;
}

export function replacedTorrentsOfShow(showId: number): ReplacedTorrent[] {
  return getDb()
    .prepare(
      `SELECT torrent_hash AS torrentHash, label, delete_after AS deleteAfter
         FROM replaced_torrents WHERE show_id = ? ORDER BY label`,
    )
    .all(showId) as unknown as ReplacedTorrent[];
}

export function postponeReplacedTorrent(torrentHash: string, untilMs: number): void {
  getDb()
    .prepare("UPDATE replaced_torrents SET delete_after = ? WHERE torrent_hash = ?")
    .run(sqliteTime(untilMs), torrentHash);
}

export function forgetReplacedTorrent(torrentHash: string): void {
  getDb().prepare("DELETE FROM replaced_torrents WHERE torrent_hash = ?").run(torrentHash);
}

// Eticheta din torrent-display.ts, cu rezervă pentru torrentele fără rând.
export function torrentLabel(torrentHash: string): string {
  return torrentVersionLabel(torrentHash) ?? "titlu necunoscut";
}

export function usernameOf(userId: number | null): string | null {
  if (userId == null) return null;
  const row = getDb().prepare("SELECT username FROM users WHERE id = ?").get(userId) as
    { username: string } | undefined;
  return row?.username ?? null;
}

// Data SQLite (UTC) → „27.10.2026, 14:05”, ora României.
export function formatDeleteTime(v: string): string {
  return new Date(sqliteUtcMs(v)).toLocaleString("ro-RO", {
    timeZone: "Europe/Bucharest",
    dateStyle: "short",
    timeStyle: "short",
  });
}
