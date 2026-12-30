// Cât a urcat qBittorrent în ultimele 24h. API-ul dă doar totalul dintotdeauna
// și pe cel de la pornire, deci totalul se notează periodic (sarcina
// „qbit-upload” a Watcher-ului), iar cifra e diferența. Server-only.

import { getDb } from "../db";

const HOUR = 60 * 60 * 1000;
const WINDOW_MS = 24 * HOUR;
// Sarcina rulează la 10 min: fără toleranță, eșantionul de acum 24h ar ieși din
// fereastră cu câteva secunde înainte de următorul.
const TOLERANCE_MS = 5 * 60 * 1000;

export function recordUploadSample(total: number, now = Date.now()): void {
  const db = getDb();
  // Un total mai mare decât cel curent = statistici qBittorrent resetate sau
  // nesalvate la o oprire bruscă; diferența față de el ar fi greșită.
  db.prepare("DELETE FROM qbit_upload_samples WHERE total > ? OR ts < ?").run(
    total,
    now - WINDOW_MS - HOUR,
  );
  db.prepare("INSERT OR REPLACE INTO qbit_upload_samples (ts, total) VALUES (?, ?)").run(
    now,
    total,
  );
}

// `since` = momentul de la care se numără: mai recent de 24h cât istoricul e
// încă scurt. Null fără niciun eșantion în fereastră.
export function uploadInLastDay(
  total: number,
  now = Date.now(),
): { bytes: number; since: number } | null {
  const first = getDb()
    .prepare("SELECT ts, total FROM qbit_upload_samples WHERE ts >= ? ORDER BY ts LIMIT 1")
    .get(now - WINDOW_MS - TOLERANCE_MS) as { ts: number; total: number } | undefined;
  return first ? { bytes: Math.max(0, total - first.total), since: first.ts } : null;
}
