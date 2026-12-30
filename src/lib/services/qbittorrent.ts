import { createServerFn } from "@tanstack/react-start";
import { cachedAsync, errMsg, type ServiceStatus } from "./shared";
import { qbitGet, qbitPostForm, resetQbitCookie } from "../qbit-client";
import { qbitConfiguredCreds } from "../qbit-config";

export interface QbitTorrent {
  hash: string;
  name: string;
  progress: number;
  dlspeed: number;
  upspeed: number;
  eta: number;
  state: string;
  size: number;
  numSeeds: number;
  numLeechs: number;
  ratio: number;
  uploaded: number;
  addedOn: number; // unix timestamp
  category?: string;
}

export interface QbitData {
  status: ServiceStatus;
  error?: string;
  version?: string;
  dlSpeed: number;
  upSpeed: number;
  dlSpeedLimit: number;
  upSpeedLimit: number;
  totalDl: number;
  totalUp: number;
  freeSpaceOnDisk: number;
  globalRatio: number;
  torrents: QbitTorrent[];
  counts: { downloading: number; seeding: number; paused: number; total: number };
  sessionDl: number;
  sessionUp: number;
  alltimeDl?: number;
  alltimeUp?: number;
  // De când se numără sessionDl/sessionUp.
  startedAt?: number | null;
  // Cea mai bună viteză măsurată de speedtest (bytes/s): maximul cadranelor.
  lineSpeed?: { down: number; up: number };
  largestEta?: { name: string; eta: number; remaining: number } | null;
  perCategory?: Array<{ category: string; count: number; dlspeed: number; upspeed: number }>;
}

export const qbitAction = createServerFn({ method: "POST" })
  .validator((data: { hashes: string[] | "all"; action: "pause" | "resume" | "delete" }) => data)
  .handler(async ({ data }): Promise<{ ok: boolean; error?: string }> => {
    const { requireAdmin } = await import("../auth/admin.server");
    // Fără try: sesiunea expirată ajunge la client ca eroare (redirect la login).
    await requireAdmin();
    const creds = qbitConfiguredCreds();
    if (!creds) return { ok: false, error: "qBittorrent not configured" };
    const { url, user, pass } = creds;
    const hashesStr = data.hashes === "all" ? "all" : data.hashes.join("|");
    try {
      if (data.action === "delete") {
        const { assertDisksOk } = await import("./disk-health.server");
        await assertDisksOk();
        // Categoria fiecărui torrent decide biblioteca Plex de rescanat — citită
        // ÎNAINTE de ștergere. encodeURIComponent: hash-urile vin de la client și
        // intră brut în query string (un „&” ar adăuga parametri).
        const categoriesBeforeDelete = await qbitGet(
          url,
          `/api/v2/torrents/info?hashes=${encodeURIComponent(hashesStr)}`,
          user,
          pass,
        )
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => [] as Array<{ category?: string }>);
        const categories = new Set(
          (categoriesBeforeDelete as Array<{ category?: string }>).map((t) => t.category ?? ""),
        );

        const res = await qbitPostForm(url, "/api/v2/torrents/delete", user, pass, {
          hashes: hashesStr,
          deleteFiles: "true",
        });
        if (res.ok) {
          const { refreshPlexLibraryAndEmptyTrash, refreshPlexLibrariesAndEmptyTrash } =
            await import("../plex-refresh");
          const hasMovies = categories.has("filme");
          const hasShows = categories.has("seriale");
          if (hasMovies && !hasShows) {
            refreshPlexLibraryAndEmptyTrash("movie").catch(() => {});
          } else if (hasShows && !hasMovies) {
            refreshPlexLibraryAndEmptyTrash("show").catch(() => {});
          } else {
            // Categorii amestecate sau necunoscute — ambele biblioteci.
            refreshPlexLibrariesAndEmptyTrash().catch(() => {});
          }
        }
        return { ok: res.ok };
      }
      const primary =
        data.action === "pause" ? "/api/v2/torrents/pause" : "/api/v2/torrents/resume";
      const fallback = data.action === "pause" ? "/api/v2/torrents/stop" : "/api/v2/torrents/start";
      let res = await qbitPostForm(url, primary, user, pass, { hashes: hashesStr });
      let primaryError: string | undefined;
      // qBittorrent 5.x n-are /pause și /resume (404) — încercăm /stop, /start.
      // Alte eșecuri se raportează direct.
      if (!res.ok) {
        if (res.status === 404) {
          res = await qbitPostForm(url, fallback, user, pass, { hashes: hashesStr });
        } else {
          const t = await res.text().catch(() => "");
          primaryError = `HTTP ${res.status} ${t.slice(0, 120)}`;
        }
      }
      if (primaryError) return { ok: false, error: primaryError };
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        return { ok: false, error: `HTTP ${res.status} ${t.slice(0, 120)}` };
      }
      return { ok: true };
    } catch (e) {
      resetQbitCookie();
      return { ok: false, error: errMsg(e) };
    }
  });

// Cache comun tuturor clienților (cachedAsync).
const QBIT_TTL_MS = 800; // sub ritmul minim al clientului (1s) — vezi host.ts

export const getQbit = createServerFn({ method: "GET" }).handler(async (): Promise<QbitData> => {
  const { requireAdmin } = await import("../auth/admin.server");
  await requireAdmin();
  return cachedAsync("qbit", QBIT_TTL_MS, collectQbitData);
});

async function collectQbitData(): Promise<QbitData> {
  const creds = qbitConfiguredCreds();
  if (!creds) {
    return {
      status: "error",
      error: "QBIT_URL / QBIT_USERNAME / QBIT_PASSWORD not configured",
      dlSpeed: 0,
      upSpeed: 0,
      dlSpeedLimit: 0,
      upSpeedLimit: 0,
      totalDl: 0,
      totalUp: 0,
      freeSpaceOnDisk: 0,
      globalRatio: 0,
      torrents: [],
      counts: { downloading: 0, seeding: 0, paused: 0, total: 0 },
      sessionDl: 0,
      sessionUp: 0,
    };
  }
  const { url, user, pass } = creds;
  try {
    const [versionRes, xferRes, torrentsRes] = await Promise.all([
      qbitGet(url, "/api/v2/app/version", user, pass),
      qbitGet(url, "/api/v2/transfer/info", user, pass),
      qbitGet(url, "/api/v2/torrents/info?sort=dlspeed&reverse=true", user, pass),
    ]);
    interface QbitTorrentRaw {
      hash: string;
      name: string;
      progress?: number;
      dlspeed?: number;
      upspeed?: number;
      eta?: number;
      state: string;
      size?: number;
      num_seeds?: number;
      num_leechs?: number;
      ratio?: number;
      uploaded?: number;
      added_on?: number;
      category?: string;
    }
    interface QbitTransferInfo {
      dl_info_speed?: number;
      up_info_speed?: number;
      dl_rate_limit?: number;
      up_rate_limit?: number;
      dl_info_data?: number;
      up_info_data?: number;
      global_ratio?: number;
    }
    interface QbitMainData {
      server_state?: { free_space_on_disk?: number; alltime_dl?: number; alltime_ul?: number };
    }

    const version = (await versionRes.text()).trim();
    const xfer: QbitTransferInfo = await xferRes.json();
    const torrentsRaw: QbitTorrentRaw[] = await torrentsRes.json();

    // Spațiul liber, din preferințe.
    let freeSpace = 0;
    let alltimeDl = 0;
    let alltimeUp = 0;
    try {
      const mainRes = await qbitGet(url, "/api/v2/sync/maindata", user, pass);
      const main: QbitMainData = await mainRes.json();
      freeSpace = Number(main?.server_state?.free_space_on_disk ?? 0);
      alltimeDl = Number(main?.server_state?.alltime_dl ?? 0);
      alltimeUp = Number(main?.server_state?.alltime_ul ?? 0);
    } catch {
      // Spațiul liber rămâne 0 — endpoint indisponibil pe unele versiuni.
    }

    const { qbitStartedAt } = await import("./qbit-started.server");
    const startedAt = await cachedAsync("qbit:started", 60_000, qbitStartedAt);

    const { getDb } = await import("../db");
    const lineSpeed = getDb()
      .prepare(
        `SELECT COALESCE(MAX(download), 0) AS down, COALESCE(MAX(upload), 0) AS up
           FROM speedtest_history`,
      )
      .get() as { down: number; up: number };

    const torrents: QbitTorrent[] = torrentsRaw.map((t) => ({
      hash: t.hash,
      name: t.name,
      progress: Number(t.progress ?? 0),
      dlspeed: Number(t.dlspeed ?? 0),
      upspeed: Number(t.upspeed ?? 0),
      eta: Number(t.eta ?? 0),
      state: t.state,
      size: Number(t.size ?? 0),
      numSeeds: Number(t.num_seeds ?? 0),
      numLeechs: Number(t.num_leechs ?? 0),
      ratio: Number(t.ratio ?? 0),
      uploaded: Number(t.uploaded ?? 0),
      addedOn: Number(t.added_on ?? 0),
      category: t.category || undefined,
    }));

    let downloading = 0,
      seeding = 0,
      paused = 0;
    for (const t of torrentsRaw) {
      // qBittorrent 5.x: pausedDL/UP → stoppedDL/UP; fără „stopped”, torrentele
      // oprite cădeau la seeding.
      if (t.state?.includes("paused") || t.state?.includes("stopped")) paused++;
      else if (t.state?.includes("UP") || t.state === "uploading" || t.state === "stalledUP")
        seeding++;
      else downloading++;
    }

    // Cea mai mare descărcare rămasă.
    let largestEta: { name: string; eta: number; remaining: number } | null = null;
    for (const t of torrentsRaw) {
      const p = Number(t.progress ?? 0);
      if (p >= 1) continue;
      const remaining = Number(t.size ?? 0) * (1 - p);
      if (!largestEta || remaining > largestEta.remaining) {
        largestEta = { name: t.name, eta: Number(t.eta ?? 0), remaining };
      }
    }

    // Agregare pe categorii.
    const catMap = new Map<string, { count: number; dlspeed: number; upspeed: number }>();
    for (const t of torrentsRaw) {
      const cat = (t.category && String(t.category)) || "uncategorized";
      const prev = catMap.get(cat) ?? { count: 0, dlspeed: 0, upspeed: 0 };
      catMap.set(cat, {
        count: prev.count + 1,
        dlspeed: prev.dlspeed + Number(t.dlspeed ?? 0),
        upspeed: prev.upspeed + Number(t.upspeed ?? 0),
      });
    }
    const perCategory = Array.from(catMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.count - a.count);

    return {
      status: "ok",
      version,
      dlSpeed: Number(xfer?.dl_info_speed ?? 0),
      upSpeed: Number(xfer?.up_info_speed ?? 0),
      dlSpeedLimit: Number(xfer?.dl_rate_limit ?? 0),
      upSpeedLimit: Number(xfer?.up_rate_limit ?? 0),
      totalDl: Number(xfer?.dl_info_data ?? 0),
      totalUp: Number(xfer?.up_info_data ?? 0),
      freeSpaceOnDisk: freeSpace,
      globalRatio: Number(xfer?.global_ratio ?? 0),
      torrents,
      counts: { downloading, seeding, paused, total: torrentsRaw.length },
      sessionDl: Number(xfer?.dl_info_data ?? 0),
      sessionUp: Number(xfer?.up_info_data ?? 0),
      alltimeDl,
      alltimeUp,
      startedAt,
      lineSpeed,
      largestEta,
      perCategory,
    };
  } catch (e) {
    // Aruncăm, nu un răspuns „ok” cu status:"error": react-query ar goli `data`
    // la un eșec tranzitoriu, pe când la eroare păstrează ultimele date bune
    // (`keepPrev`) — pagina nu mai clipește la o cădere scurtă de rețea.
    resetQbitCookie();
    throw new Error(errMsg(e), { cause: e });
  }
}
