import { getDb } from "../db";
import { qbitCompletedAt, qbitLogin, qbitPostForm, qbitTorrentRootPath } from "../qbit-client";
import { qbitEnv } from "../qbit-config";
import {
  refreshPlexLibraryAndEmptyTrash,
  refreshPlexLibrariesAndEmptyTrash,
} from "../plex-refresh";
import { deleteMediaByTorrentHash } from "../media/media";
import {
  forgetReplacedTorrent,
  listReplacedTorrents,
  listDueDeletions,
  postponeReplacedTorrent,
  DELETE_DELAY_HOURS,
  scheduledDeletion,
  torrentLabel,
  usernameOf,
} from "../media/scheduled-delete";

// Ștergerea efectivă: qBittorrent (torrent + fișiere), resturile de pe disc,
// rândurile din `media` și Plex. Drepturile și termenul le verifică apelanții
// (deleteMediaEntry din log.ts, „Ștergeri programate”).
export async function deleteTorrentNow(row: {
  torrent_hash: string;
  media_type: string | null;
  imdb_id: string | null;
}): Promise<void> {
  // Și pentru admin: golirea coșului Plex pe un disc lipsă șterge biblioteca.
  const { assertDisksOk } = await import("../services/disk-health.server");
  await assertDisksOk();
  const db = getDb();
  let rootPath: string | null;
  // Dacă qBittorrent nu șterge, ne oprim aici: rândurile rămân (și ștergerea
  // programată cu ele), altfel torrentul și fișierele ar rămâne pe veci, fără
  // urmă în aplicație.
  try {
    const env = qbitEnv();
    const qbitUrl = env.url;
    const user = env.user ?? "";
    const pass = env.pass ?? "";
    // Login proaspăt, nu cookie-ul din cache.
    await qbitLogin(qbitUrl, user, pass);

    // Calea reală, înainte de ștergere — numele din DB poate diferi de folderul
    // de pe disc. Rădăcina, nu content_path: altfel un fișier unic își lasă
    // folderul gol.
    rootPath = await qbitTorrentRootPath(qbitUrl, row.torrent_hash, user, pass);

    const res = await qbitPostForm(qbitUrl, "/api/v2/torrents/delete", user, pass, {
      hashes: row.torrent_hash,
      deleteFiles: "true",
    });
    if (!res.ok) throw new Error("ștergerea a fost refuzată");
  } catch (e) {
    throw new Error(
      `qBittorrent nu a șters torrentul (${e instanceof Error ? e.message : String(e)})`,
      { cause: e },
    );
  }

  // Ce a rămas după qBittorrent (subtitrările scrise de aplicație).
  if (rootPath) {
    const { removeTorrentResidue } = await import("./disk-cleanup");
    await removeTorrentResidue(rootPath);
  }

  // Toate rândurile cu același hash (episoadele unui pachet), nu doar cel
  // apăsat — altfel restul rămân „se descarcă” pe veci.
  deleteMediaByTorrentHash(row.torrent_hash);

  // Rândurile „fantomă” ale aceluiași titlu, fără hash (de la un backfill
  // vechi) — altfel rămân orfane (Pompeii, 2 sept. 2026). `parent_id IS NOT
  // NULL` e esențial: rândul-părinte al serialului n-are hash, iar ștergerea lui
  // lua prin CASCADE episoadele tuturor sezoanelor (Walter Boys, 6 sept. 2026).
  if (row.imdb_id) {
    db.prepare(
      "DELETE FROM media WHERE imdb_id = ? AND torrent_hash IS NULL AND parent_id IS NOT NULL",
    ).run(row.imdb_id);

    // Rândul-serial se curăță doar când pachetul șters era ultimul lui.
    db.prepare(
      `DELETE FROM media WHERE imdb_id = ? AND media_type = 'tv_show'
         AND id NOT IN (SELECT parent_id FROM media WHERE parent_id IS NOT NULL)`,
    ).run(row.imdb_id);
  }

  // Refresh Plex mereu, după media_type (RO Dubbed amestecă filme și seriale);
  // fără el, ambele biblioteci — altfel titlul rămânea fantomă în Plex
  // (Avatar, 2 sept. 2026).
  try {
    if (row.media_type) {
      const plexType = row.media_type === "movie" ? "movie" : "show";
      await refreshPlexLibraryAndEmptyTrash(plexType);
    } else {
      await refreshPlexLibrariesAndEmptyTrash();
    }
  } catch (e) {
    console.error("[filelist] Eroare la refresh Plex după ștergere:", e);
  }
}

// Ștergerile cu termenul atins, scrise în jurnal. O ștergere eșuată rămâne
// programată. Întoarce câte s-au executat.
// Întoarce titlurile șterse și pe cele eșuate, pentru istoricul Watcher-ului.
export async function runDueDeletions(
  nowMs = Date.now(),
): Promise<{ deleted: string[]; errors: string[] }> {
  const { finalizingHashes } = await import("./download-tracker");
  const { logActivity } = await import("../activity-log");
  const deleted: string[] = [];
  const errors: string[] = [];
  for (const due of listDueDeletions(nowMs)) {
    let label: string | null = null;
    try {
      // Cineva poate să fi renunțat între timp.
      if (!scheduledDeletion(due.torrentHash)) continue;
      // Torrent tocmai terminat, încă în finalizare — rămâne pentru data viitoare.
      if (finalizingHashes().has(due.torrentHash)) continue;
      const row = getDb()
        .prepare("SELECT media_type, imdb_id FROM media WHERE id = ?")
        .get(due.mediaId) as { media_type: string | null; imdb_id: string | null } | undefined;
      if (!row) continue;
      label = torrentLabel(due.torrentHash);
      await deleteTorrentNow({ ...row, torrent_hash: due.torrentHash });
      const by = usernameOf(due.byUserId);
      await logActivity(
        "title_delete",
        `Șters la termen: ${label}${by ? ` (programat de ${by})` : ""}`,
        { torrentHash: due.torrentHash, action: "deleted_scheduled", user: by },
      );
      deleted.push(label);
    } catch (e) {
      console.warn(`[scheduled-delete] Ștergerea ${due.torrentHash} a eșuat:`, e);
      errors.push(
        `${label ?? torrentLabel(due.torrentHash)}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  await deleteReplacedTorrents(nowMs, deleted, errors);
  return { deleted, errors };
}

// „Șterge acum” din fișa serialului — doar torrente aflate deja la înlocuite.
export async function deleteReplacedNow(torrentHash: string, by: string): Promise<void> {
  const queued = listReplacedTorrents().find((r) => r.torrentHash === torrentHash);
  if (!queued) throw new Error("Torrentul nu mai e programat pentru ștergere");
  const { finalizingHashes } = await import("./download-tracker");
  if (finalizingHashes().has(torrentHash)) {
    throw new Error("Descărcarea tocmai se finalizează — încearcă peste un minut");
  }
  if (getDb().prepare("SELECT 1 FROM media WHERE torrent_hash = ?").get(torrentHash)) {
    forgetReplacedTorrent(torrentHash);
    throw new Error("Torrentul e din nou în bibliotecă — nu l-am șters");
  }
  await deleteTorrentNow({ torrent_hash: torrentHash, media_type: "episode", imdb_id: null });
  forgetReplacedTorrent(torrentHash);
  const { logActivity } = await import("../activity-log");
  await logActivity(
    "title_delete",
    `Șters pe loc, înlocuit de pachetul de sezon: ${queued.label} (de ${by})`,
    { torrentHash, action: "deleted_replaced", user: by },
  );
}

// Torrentele de episod înlocuite de un pachet de sezon: se șterg după fereastra
// de hit and run, sau pe loc dacă trackerul nu le mai are.
async function deleteReplacedTorrents(
  nowMs: number,
  deleted: string[],
  errors: string[],
): Promise<void> {
  const queued = listReplacedTorrents(nowMs);
  if (queued.length === 0) return;
  const { finalizingHashes } = await import("./download-tracker");
  const { isUnregistered } = await import("../services/qbit-tracker-check");
  const { url, user, pass } = qbitEnv();
  // Înlocuit cât încă se descărca: termenul pus atunci nu știa când se termină,
  // deci fereastra de hit and run se socotește din nou.
  const ready = await Promise.all(
    queued.map(async (r) => {
      let keepUntil: number | null = null;
      if (r.due) {
        const done = await qbitCompletedAt(url, r.torrentHash, user ?? "", pass ?? "");
        const until = done == null ? 0 : done + DELETE_DELAY_HOURS * 3600_000;
        if (until <= nowMs) return true;
        keepUntil = until;
      }
      if (await isUnregistered(r.torrentHash).catch(() => false)) return true;
      if (keepUntil != null) postponeReplacedTorrent(r.torrentHash, keepUntil);
      return false;
    }),
  );

  const removed: Array<{ label: string; early: boolean }> = [];
  for (const [i, { torrentHash, label, due }] of queued.entries()) {
    if (!ready[i] || finalizingHashes().has(torrentHash)) continue;
    try {
      // Readăugat între timp: are iar un rând, deci nu mai e „înlocuit”.
      if (getDb().prepare("SELECT 1 FROM media WHERE torrent_hash = ?").get(torrentHash)) {
        forgetReplacedTorrent(torrentHash);
        continue;
      }
      await deleteTorrentNow({ torrent_hash: torrentHash, media_type: "episode", imdb_id: null });
      forgetReplacedTorrent(torrentHash);
      removed.push({ label, early: !due });
      deleted.push(label);
    } catch (e) {
      console.warn(`[scheduled-delete] Ștergerea ${torrentHash} a eșuat:`, e);
      errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (removed.length === 0) return;
  const { logActivity } = await import("../activity-log");
  const { compactEpisodeList } = await import("../media/title-label");
  const names = compactEpisodeList(
    removed.map((r) => ({
      label: r.label,
      note: r.early
        ? (n) => (n > 1 ? "nu mai erau pe tracker" : "nu mai era pe tracker")
        : undefined,
    })),
  );
  await logActivity("title_delete", `Șterse, înlocuite de pachetul de sezon: ${names}`, {
    action: "deleted_replaced",
  });
}
