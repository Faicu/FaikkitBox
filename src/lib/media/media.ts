// Sursă unică pentru datele unui titlu (schema `media` în db.ts), populată de
// căile de descărcare — vezi upsertMediaEntry.

import { compactEpisodeList } from "./title-label";
import { sqliteUtcMs } from "../format";
import { getDb } from "../db";
import { detectTorrentQuality, versionQuality } from "./torrent-quality";
import {
  DELETE_DELAY_HOURS,
  deleteDelay,
  formatDeleteTime,
  queueReplacedTorrent,
} from "./scheduled-delete";
// Doar tipuri: `import type` nu trage modulele Plex în graf.
import type {
  FileSubtitleReport,
  SubtitleFileReport,
  SubtitleRejectionReport,
  SubtitleSource,
} from "../filelist/subtitle-outcomes";
import { coveredByRow, parseSeasonEpisodeFromName } from "./torrent-name-parse";
import type { PlexItemLink } from "../services/plex-library";
import type { PlexMetadataItem } from "../services/plex-shared";

// "auto" = pornit de urmărire, fără intervenție umană — se deosebește în
// notificări.
export type AddedVia = "wizard" | "manual" | "backfill" | "auto";

export interface UpsertMediaEntryInput {
  mediaType: "movie" | "episode";
  imdbId: string | null;
  tmdbId: number | null;
  title: string;
  originalTitle?: string | null;
  literalTitle?: string | null;
  year?: number | null;
  season?: number | null;
  episode?: number | null;
  overviewRo?: string | null;
  genres?: string[];
  posterPath?: string | null;
  tvStatus?: string | null;
  torrentName?: string | null;
  torrentHash?: string | null;
  filelistId?: number | null;
  category?: number | null;
  categoryName?: string | null;
  size?: number;
  freeleech?: boolean;
  internal?: boolean;
  savePath?: string | null;
  isSeasonPack?: boolean;
  addedVia: AddedVia;
  requestedByUserId?: number | null;
}

// Rândul fără torrent al unui titlu (părintele unui serial, placeholder de
// film) — după tmdb_id, apoi imdb_id, apoi titlu exact. Nu doar după imdb_id:
// `imdb_id = NULL` nu se potrivește niciodată, deci un titlu fără imdb_id
// primea rând nou de fiecare dată (opt rânduri „Elita” la primul backfill).
function findExistingMediaRow(
  mediaType: "movie" | "tv_show",
  input: { imdbId: string | null; tmdbId: number | null; title: string },
): number | null {
  const db = getDb();
  if (input.tmdbId != null) {
    const row = db
      .prepare("SELECT id FROM media WHERE media_type = ? AND tmdb_id = ?")
      .get(mediaType, input.tmdbId) as { id: number } | undefined;
    if (row) return row.id;
  }
  if (input.imdbId) {
    const row = db
      .prepare("SELECT id FROM media WHERE media_type = ? AND imdb_id = ?")
      .get(mediaType, input.imdbId) as { id: number } | undefined;
    if (row) return row.id;
  }
  // Titlul exact doar când input-ul n-are niciun id — altfel un titlu nou s-ar
  // putea lipi de placeholder-ul altui titlu cu același nume (remake-uri).
  if (input.tmdbId != null || input.imdbId) return null;
  const row = db
    .prepare(
      "SELECT id FROM media WHERE media_type = ? AND tmdb_id IS NULL AND imdb_id IS NULL AND title = ?",
    )
    .get(mediaType, input.title) as { id: number } | undefined;
  return row?.id ?? null;
}

export interface MediaPlaceholderInput {
  imdbId: string | null;
  tmdbId: number | null;
  title: string;
  originalTitle?: string | null;
  literalTitle?: string | null;
  year?: number | null;
  overviewRo?: string | null;
  genres?: string[];
  posterPath?: string | null;
  tvStatus?: string | null;
  addedVia: AddedVia;
  requestedByUserId?: number | null;
}

// Creează sau actualizează rândul-părinte al unui serial, la fiecare episod
// inserat. Nu atinge coloanele de torrent — sunt doar ale episoadelor/filmelor.
function ensureMediaPlaceholder(
  mediaType: "movie" | "tv_show",
  input: MediaPlaceholderInput,
): number {
  const db = getDb();
  const existingId = findExistingMediaRow(mediaType, input);
  if (existingId != null) {
    db.prepare(
      `UPDATE media SET title = ?, original_title = ?, literal_title = ?, year = ?,
       overview_ro = ?, genres = ?, poster_path = ?, tv_status = ?, tmdb_id = ?,
       requested_by_user_id = COALESCE(requested_by_user_id, ?), updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      input.title,
      input.originalTitle ?? null,
      input.literalTitle ?? null,
      input.year ?? null,
      input.overviewRo ?? null,
      JSON.stringify(input.genres ?? []),
      input.posterPath ?? null,
      input.tvStatus ?? null,
      input.tmdbId,
      input.requestedByUserId ?? null,
      existingId,
    );
    return existingId;
  }
  const res = db
    .prepare(
      `INSERT INTO media (
        media_type, imdb_id, tmdb_id, title, original_title, literal_title, year,
        overview_ro, genres, poster_path, tv_status, added_via, requested_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      mediaType,
      input.imdbId,
      input.tmdbId,
      input.title,
      input.originalTitle ?? null,
      input.literalTitle ?? null,
      input.year ?? null,
      input.overviewRo ?? null,
      JSON.stringify(input.genres ?? []),
      input.posterPath ?? null,
      input.tvStatus ?? null,
      input.addedVia,
      input.requestedByUserId ?? null,
    );
  return Number(res.lastInsertRowid);
}

export interface LibraryTitleMatch {
  mediaId: number;
  mediaType: "movie" | "tv";
  tmdbId: number | null;
  imdbId: string | null;
  title: string;
  originalTitle: string | null;
  literalTitle: string | null;
  year: number | null;
  posterPath: string | null;
  tvStatus: string | null;
}

// Titluri existente în bibliotecă, pentru descărcarea manuală de pe Filelist:
// adminul leagă explicit torrentul de titlul corect, în loc ca rezolvarea
// automată să ghicească după IMDb-ul torrentului — greșit la spin-off-uri și
// reunion-uri indexate sub ID-ul altei producții.
export async function searchLibraryTitlesCore(query: string): Promise<LibraryTitleMatch[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const db = getDb();
  // Versiunile aceluiași film sunt un singur rezultat.
  const rows = db
    .prepare(
      `SELECT id, media_type, tmdb_id, imdb_id, title, original_title, literal_title, year, poster_path, tv_status
         FROM media
         WHERE parent_id IS NULL AND media_type IN ('movie', 'tv_show') AND title LIKE ?
         GROUP BY media_type, COALESCE(tmdb_id, -id)
         ORDER BY title LIMIT 20`,
    )
    .all(`%${q}%`) as Array<{
    id: number;
    media_type: string;
    tmdb_id: number | null;
    imdb_id: string | null;
    title: string;
    original_title: string | null;
    literal_title: string | null;
    year: number | null;
    poster_path: string | null;
    tv_status: string | null;
  }>;
  return rows.map((r) => ({
    mediaId: r.id,
    mediaType: r.media_type === "movie" ? "movie" : "tv",
    tmdbId: r.tmdb_id,
    imdbId: r.imdb_id,
    title: r.title,
    originalTitle: r.original_title,
    literalTitle: r.literal_title,
    year: r.year,
    posterPath: r.poster_path,
    tvStatus: r.tv_status,
  }));
}

export interface DownloadingMediaEntry {
  season: number | null;
  episode: number | null;
  isSeasonPack: boolean;
  torrentName: string | null;
}

// Ce e deja în curs de descărcare pentru un titlu — wizard-ul blochează
// pornirea lui a doua oară.
export async function getDownloadingMediaForTmdbIdCore(
  tmdbId: number,
  mediaType: "movie" | "tv",
): Promise<DownloadingMediaEntry[]> {
  const db = getDb();
  const dbMediaType = mediaType === "movie" ? "movie" : "episode";
  const rows = db
    .prepare(
      `SELECT season, episode, is_season_pack, torrent_name FROM media
         WHERE tmdb_id = ? AND media_type = ? AND torrent_hash IS NOT NULL AND plex_rating_key IS NULL`,
    )
    .all(tmdbId, dbMediaType) as Array<{
    season: number | null;
    episode: number | null;
    is_season_pack: number;
    torrent_name: string | null;
  }>;
  // Câte o intrare pentru fiecare sezon/episod din numele torrentului.
  return rows.flatMap((r) => {
    const covered = coveredByRow({ ...r, torrentName: r.torrent_name });
    return (covered.length ? covered : [r]).map((c) => ({
      season: c.season,
      episode: c.episode,
      isSeasonPack: !!r.is_season_pack,
      torrentName: r.torrent_name,
    }));
  });
}

// Rândul existent pentru EXACT același torrent (hash + sezon/episod) — două
// cereri aproape simultane ar crea altfel două rânduri „în curs”.
function findExistingDownloadRow(input: UpsertMediaEntryInput): number | null {
  if (!input.torrentHash) return null;
  const db = getDb();
  if (input.mediaType === "episode") {
    const row = db
      .prepare(
        `SELECT id FROM media WHERE media_type = 'episode' AND torrent_hash = ?
         AND season IS ? AND episode IS ?`,
      )
      .get(input.torrentHash, input.season ?? null, input.episode ?? null) as
      { id: number } | undefined;
    return row?.id ?? null;
  }
  const row = db
    .prepare(`SELECT id FROM media WHERE media_type = 'movie' AND torrent_hash = ?`)
    .get(input.torrentHash) as { id: number } | undefined;
  return row?.id ?? null;
}

export function upsertMediaEntry(input: UpsertMediaEntryInput): number {
  const db = getDb();

  const existingId = findExistingDownloadRow(input);
  if (existingId != null) return existingId;

  const parentId = input.mediaType === "episode" ? ensureMediaPlaceholder("tv_show", input) : null;

  // O versiune nouă a unui film preia posterul celei existente: cel din căutarea
  // wizard-ului e de obicei în engleză.
  const sibling =
    input.mediaType === "movie" && input.tmdbId
      ? (db
          .prepare(
            `SELECT poster_path FROM media
              WHERE media_type = 'movie' AND tmdb_id = ? AND poster_path IS NOT NULL
                AND (torrent_hash IS NOT NULL OR plex_rating_key IS NOT NULL)
              ORDER BY meta_refreshed_at IS NOT NULL DESC, id DESC LIMIT 1`,
          )
          .get(input.tmdbId) as { poster_path: string } | undefined)
      : undefined;

  const res = db
    .prepare(
      `INSERT INTO media (
        media_type, parent_id, imdb_id, tmdb_id, title, original_title, literal_title,
        year, season, episode, overview_ro, genres, poster_path, tv_status,
        torrent_name, torrent_hash, filelist_id, category, category_name, size, freeleech,
        internal, save_path, is_season_pack, added_via, requested_by_user_id
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      input.mediaType,
      parentId,
      input.imdbId,
      input.tmdbId,
      input.title,
      input.originalTitle ?? null,
      input.literalTitle ?? null,
      input.year ?? null,
      input.season ?? null,
      input.episode ?? null,
      input.overviewRo ?? null,
      JSON.stringify(input.genres ?? []),
      sibling?.poster_path ?? input.posterPath ?? null,
      input.tvStatus ?? null,
      input.torrentName ?? null,
      input.torrentHash ?? null,
      input.filelistId ?? null,
      input.category ?? null,
      input.categoryName ?? null,
      input.size ?? 0,
      input.freeleech ? 1 : 0,
      input.internal ? 1 : 0,
      input.savePath ?? null,
      input.isSeasonPack ? 1 : 0,
      input.addedVia,
      input.requestedByUserId ?? null,
    );
  if (input.mediaType === "movie" && input.tmdbId && input.torrentHash) {
    settleMovieWatch(input.tmdbId, detectTorrentQuality(input.torrentName ?? ""));
  }
  return Number(res.lastInsertRowid);
}

// Un film urmărit și descărcat pe alt drum (wizard, manual): la calitatea
// așteptată urmărirea se stinge, iar rezerva deja luată nu se mai descarcă a
// doua oară. La altă calitate așteptarea continuă.
function settleMovieWatch(tmdbId: number, quality: string): void {
  const db = getDb();
  const wanted = `media_type = 'movie' AND tmdb_id = ? AND auto_download = 1
    AND torrent_hash IS NULL AND plex_rating_key IS NULL`;
  db.prepare(`DELETE FROM media WHERE ${wanted} AND auto_download_quality = ?`).run(
    tmdbId,
    quality,
  );
  db.prepare(
    `UPDATE media SET auto_download_fallback_quality = NULL, watch_fallback_seen = NULL
      WHERE ${wanted} AND auto_download_fallback_quality = ?`,
  ).run(tmdbId, quality);
}

// ---------------------------------------------------------------------------
// Sincronizare ulterioară, pe torrent_hash (un pachet de sezon are mai multe
// rânduri pe același hash). Fără rând potrivit nu se creează nimic.
// ---------------------------------------------------------------------------

// Sursa subtitrării, din outcome-ul ensureRomanianSubtitle (subtitles.ts). La
// descărcări sursa (OpenSubtitles sau subs.ro) vine ca argument separat.
const SUBTITLE_SOURCE_BY_OUTCOME: Record<string, string | null> = {
  already_embedded: "embedded",
  audio_already_romanian: "audio_ro",
  srt_already_ok: "tracked_srt",
  renamed_srt: "tracked_srt",
  reencoded_srt: "tracked_srt",
  season_corrected: "season_aggregate",
  season_already_ok: "season_aggregate",
};

const HAS_ROMANIAN_OUTCOMES = new Set([
  "already_embedded",
  "audio_already_romanian",
  "srt_already_ok",
  "renamed_srt",
  "reencoded_srt",
  "retimed_srt",
  "downloaded",
  "downloaded_approximate",
  "approximate_kept",
  "season_corrected",
  "season_already_ok",
]);

// `media.subtitle_report`: raportul unui fișier sau, pe placeholder-ul unui
// pachet, al întregului pachet.
interface PackSubtitleReport {
  files: SubtitleFileReport[];
  rejected: SubtitleRejectionReport[];
  episodeDetails: Record<string, string>;
}

function episodeReport(
  file: SubtitleFileReport,
  rejected: SubtitleRejectionReport[],
): FileSubtitleReport {
  return { file, rejected: rejected.filter((r) => r.episode === file.episode) };
}

const isDownloadOutcome = (outcome: string) =>
  outcome === "downloaded" || outcome === "downloaded_approximate";

// Starea unui episod creat din placeholder-ul unui pachet: partea lui din
// raport, sau starea pachetului dacă n-are una.
export function episodeSubtitleState(
  pack: {
    has_romanian_subtitle: number;
    subtitle_source: string | null;
    subtitle_detail: string | null;
    subtitle_approximate: number;
    subtitle_report: string | null;
  },
  season: number,
  episode: number,
) {
  const inherited = {
    hasRo: pack.has_romanian_subtitle,
    source: pack.subtitle_source,
    detail: pack.subtitle_detail,
    approximate: pack.subtitle_approximate,
    report: null as string | null,
  };
  let report: PackSubtitleReport;
  try {
    report = JSON.parse(pack.subtitle_report ?? "null");
  } catch {
    return inherited;
  }
  const key = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  const file = Array.isArray(report?.files) ? report.files.find((f) => f.episode === key) : null;
  if (!file) return inherited;
  return {
    hasRo: HAS_ROMANIAN_OUTCOMES.has(file.outcome) ? 1 : 0,
    source: isDownloadOutcome(file.outcome)
      ? file.source
      : file.outcome === "retimed_srt" || file.outcome === "approximate_kept"
        ? inherited.source
        : (SUBTITLE_SOURCE_BY_OUTCOME[file.outcome] ?? null),
    detail: report.episodeDetails?.[key] ?? pack.subtitle_detail,
    approximate:
      file.outcome === "downloaded_approximate" || file.outcome === "approximate_kept" ? 1 : 0,
    report: JSON.stringify(episodeReport(file, report.rejected ?? [])),
  };
}

// Resincronizarea rescrie același .srt, deci sursa și release-ul rămân cele
// din raportul de dinainte — pipeline-ul nu le mai știe. Completate înainte de
// jurnal și de DB, ca să apară la fel în ambele.
export function fillRetimedSources(torrentHash: string, files: SubtitleFileReport[]): void {
  const retimed = files.filter((f) => f.outcome === "retimed_srt" && !f.source);
  if (retimed.length === 0) return;
  const previous = new Map<string | null, SubtitleFileReport>();
  const rows = getDb()
    .prepare(
      "SELECT subtitle_report FROM media WHERE torrent_hash = ? AND subtitle_report IS NOT NULL",
    )
    .all(torrentHash) as unknown as { subtitle_report: string }[];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.subtitle_report) as Partial<
        FileSubtitleReport & PackSubtitleReport
      >;
      for (const f of parsed.files ?? (parsed.file ? [parsed.file] : [])) {
        if (f.source && !previous.has(f.episode)) previous.set(f.episode, f);
      }
    } catch {
      // Raport corupt: sursa rămâne necunoscută.
    }
  }
  for (const f of retimed) {
    const prev = previous.get(f.episode);
    if (!prev) continue;
    f.source = prev.source;
    f.release = prev.release;
    f.matchedCriteria = prev.matchedCriteria;
    f.maxCriteria = prev.maxCriteria;
  }
}

// După fiecare verificare/corectare de subtitrare: întâi starea torrentului,
// apoi, la un pachet, fiecare episod cu rezultatul lui. Înainte, fiecare
// episod primea agregatul sezonului — „are subtitrare” pentru tot sezonul de
// îndată ce un singur episod fusese corectat.
export function updateMediaSubtitleStatus(
  torrentHash: string,
  result: {
    outcome: string;
    detail: string;
    source?: SubtitleSource | null;
    files?: SubtitleFileReport[];
    rejected?: SubtitleRejectionReport[];
    episodeDetails?: Record<string, string>;
  },
): void {
  const files = result.files ?? [];
  const isPack = result.episodeDetails !== undefined;
  const reportOf = (file: SubtitleFileReport) =>
    JSON.stringify(episodeReport(file, result.rejected ?? []));
  // Rândurile fără raport propriu (placeholder-ul pachetului) primesc raportul
  // întreg — din el resolveSeasonPackPlexLinks scoate starea fiecărui episod.
  const packReport: PackSubtitleReport | null = isPack
    ? { files, rejected: result.rejected ?? [], episodeDetails: result.episodeDetails ?? {} }
    : null;
  // Episoadele cu raport propriu se scriu mai jos — scrise și aici, agregatul
  // le-ar suprascrie, iar `srt_already_ok` n-ar mai avea ce păstra.
  const ownKeys = isPack
    ? files.map((f) => f.episode).filter((k): k is string => !!k && /^S\d+E\d+$/.test(k))
    : [];
  const exclude = ownKeys.length
    ? ` AND (season IS NULL OR episode IS NULL OR printf('S%02dE%02d', season, episode) NOT IN (${ownKeys.map(() => "?").join(", ")}))`
    : "";
  writeSubtitleStatus(
    `WHERE torrent_hash = ?${exclude}`,
    [torrentHash, ...ownKeys],
    result.outcome,
    result.detail,
    result.source ?? null,
    packReport ? JSON.stringify(packReport) : files.length === 1 ? reportOf(files[0]) : null,
  );
  if (!isPack) return;
  for (const file of files) {
    const m = file.episode?.match(/^S(\d+)E(\d+)$/);
    if (!m) continue;
    writeSubtitleStatus(
      "WHERE torrent_hash = ? AND season = ? AND episode = ?",
      [torrentHash, Number(m[1]), Number(m[2])],
      file.outcome,
      result.episodeDetails?.[file.episode!] ?? result.detail,
      file.source,
      reportOf(file),
    );
  }
}

function writeSubtitleStatus(
  where: string,
  whereArgs: Array<string | number>,
  outcome: string,
  detail: string,
  downloadedSource: SubtitleSource | null,
  report: string | null,
): void {
  // Sursa contează doar la o descărcare reușită — la `download_failed` pe disc
  // n-a ajuns nimic.
  const source = isDownloadOutcome(outcome)
    ? downloadedSource
    : (SUBTITLE_SOURCE_BY_OUTCOME[outcome] ?? null);
  // O reverificare fără schimbări pe disc (`srt_already_ok`,
  // `season_already_ok`) nu rescrie sursa, detaliul și raportul — altfel un
  // .srt de pe subs.ro devenea „.srt din torrent” la primul „Corectează”
  // (S.W.A.T. Exiles, 9 oct. 2026). Se actualizează doar data verificării.
  const keepPrevious =
    outcome === "srt_already_ok" ||
    outcome === "season_already_ok" ||
    outcome === "approximate_kept";
  const keep = keepPrevious ? 1 : 0;
  // Resincronizarea păstrează sursa (același fișier, alți timpi).
  const keepSource = keepPrevious || outcome === "retimed_srt" ? 1 : 0;
  // Verificată acum și găsită cu timpii greșiți: devine „aproximativă”, cu
  // detaliul și raportul noi (reîncercarea zilnică o poate înlocui).
  let defective = false;
  if (outcome === "approximate_kept" && report) {
    try {
      defective =
        (JSON.parse(report) as { file?: { syncGood?: boolean } }).file?.syncGood === false;
    } catch {
      // Raport corupt: starea rămâne cum era.
    }
  }
  // Resincronizată doar după audio (fără sincronizare măsurată): rămâne cât de
  // sigură era — audio corectează decalajul, nu confirmă traducerea.
  let unmeasured = false;
  if (outcome === "retimed_srt" && report) {
    try {
      const parsed = JSON.parse(report) as { file?: { syncScore?: number | null } };
      unmeasured = parsed.file != null && parsed.file.syncScore == null;
    } catch {
      // Raport corupt: tratat ca măsurat.
    }
  }
  const keepText = keep && !defective ? 1 : 0;
  const keepApproximate = (keep || unmeasured) && !defective ? 1 : 0;
  getDb()
    .prepare(
      `UPDATE media SET has_romanian_subtitle = ?,
       subtitle_source = CASE WHEN ? AND subtitle_source IS NOT NULL THEN subtitle_source ELSE ? END,
       subtitle_detail = CASE WHEN ? AND subtitle_source IS NOT NULL AND subtitle_detail IS NOT NULL
                              THEN subtitle_detail ELSE ? END,
       subtitle_report = CASE WHEN ? AND subtitle_source IS NOT NULL AND subtitle_report IS NOT NULL
                              THEN subtitle_report ELSE ? END,
       subtitle_approximate = CASE WHEN ? AND subtitle_source IS NOT NULL
                                   THEN subtitle_approximate ELSE ? END,
       has_romanian_audio = CASE WHEN ? = 1 THEN 1 ELSE has_romanian_audio END,
       subtitle_checked_at = datetime('now'), updated_at = datetime('now')
       ${where}`,
    )
    .run(
      HAS_ROMANIAN_OUTCOMES.has(outcome) ? 1 : 0,
      keepSource,
      source,
      keepText,
      detail,
      keepText,
      report,
      keepApproximate,
      outcome === "downloaded_approximate" || defective ? 1 : 0,
      outcome === "audio_already_romanian" ? 1 : 0,
      ...whereArgs,
    );
}

// După „Șterge subtitrare”: .srt-ul a dispărut, starea redevine „fără RO”.
export function clearMediaSubtitleStatus(torrentHash: string): void {
  getDb()
    .prepare(
      `UPDATE media SET has_romanian_subtitle = 0, subtitle_source = NULL, subtitle_detail = NULL,
       subtitle_report = NULL, subtitle_approximate = 0,
       subtitle_checked_at = datetime('now'), updated_at = datetime('now')
       WHERE torrent_hash = ?`,
    )
    .run(torrentHash);
}

// Marchează finalizarea unui torrent ajuns la 100% (finalizeDownload).
// Întoarce `true` doar pentru apelantul care a marcat efectiv: `completed_at
// IS NULL` face din UPDATE o gardă atomică, deci a doua finalizare a aceluiași
// hash nu mai trimite notificare și nu mai rulează subtitrările. Pe hash, nu pe
// id-ul Filelist: un pachet are zeci de rânduri, dar o singură finalizare.
// O ștergere cerută în timpul descărcării își primește aici termenul.
export function markMediaCompleted(torrentHash: string): boolean {
  const res = getDb()
    .prepare(
      `UPDATE media SET completed_at = datetime('now'), updated_at = datetime('now'),
              delete_scheduled_at = CASE WHEN delete_requested_at IS NOT NULL
                THEN datetime('now', '+${DELETE_DELAY_HOURS} hours') END
       WHERE torrent_hash = ? AND completed_at IS NULL`,
    )
    .run(torrentHash);
  return Number(res.changes ?? 0) > 0;
}

export interface UnfinishedTorrent {
  torrentHash: string;
  torrentName: string;
  // Din media_type: decide biblioteca Plex de rescanat.
  isMovie: boolean;
  imdbId: string | null;
}

// Descărcările neterminate, urmărite de sarcina „downloads”. Un rând per
// torrent (un pachet are N rânduri pe același hash). Filtrele:
// - `plex_rating_key IS NULL`: backfill-ul din Plex (15 aug.) a lăsat 77 de
//   rânduri cu hash și fără `completed_at`, deși erau demult în Plex;
// - `added_at` în ultimele 14 zile: un torrent abandonat n-are ce aștepta. Era
//   48h, de la buclele în memorie; un sezon 4K cu un singur seeder (45 GB)
//   poate depăși ușor două zile.
export function listUnfinishedTorrents(): UnfinishedTorrent[] {
  const rows = getDb()
    .prepare(
      `SELECT torrent_hash, MIN(torrent_name) AS torrent_name,
              MIN(imdb_id) AS imdb_id,
              MAX(media_type = 'movie') AS is_movie
         FROM media
        WHERE completed_at IS NULL
          AND torrent_hash IS NOT NULL
          AND plex_rating_key IS NULL
          AND added_at > datetime('now', '-14 days')
        GROUP BY torrent_hash`,
    )
    .all() as unknown as Array<{
    torrent_hash: string;
    torrent_name: string | null;
    imdb_id: string | null;
    is_movie: number;
  }>;

  return rows.map((r) => ({
    torrentHash: r.torrent_hash,
    torrentName: r.torrent_name ?? r.torrent_hash,
    isMovie: !!r.is_movie,
    imdbId: r.imdb_id,
  }));
}

// Torrentele terminate de cel mult `minutes` minute și încă nelegate — sarcina
// „downloads” încearcă legarea la fiecare tact, apoi le ia reconcilierea.
export function listRecentlyCompletedUnlinked(minutes: number): string[] {
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT torrent_hash FROM media
        WHERE torrent_hash IS NOT NULL
          AND plex_rating_key IS NULL
          AND completed_at IS NOT NULL
          AND completed_at > datetime('now', ?)`,
    )
    .all(`-${minutes} minutes`) as Array<{ torrent_hash: string }>;
  return rows.map((r) => r.torrent_hash);
}

// La „Șterge titlul complet”: torrentul șters dispare și din `media`.
export function deleteMediaByTorrentHash(torrentHash: string): void {
  getDb().prepare("DELETE FROM media WHERE torrent_hash = ?").run(torrentHash);
}

// Leagă un rând de item-ul lui din Plex (ratingKey, calitate, durată). Apelat
// cu reîncercări — scanarea Plex e asincronă. Sare peste pachete (un rând nu
// poate purta N ratingKey-uri). true = legat, deci reîncercările se opresc.
export async function resolveMediaPlexLinkByTorrentHash(torrentHash: string): Promise<boolean> {
  const db = getDb();
  // Întâi un rând NElegat: un pachet în desfacere coexistă cu episoadele deja
  // extrase, iar un rând legat l-ar masca pe cel care încă are treabă.
  const row = db
    .prepare(
      `SELECT id, media_type, tmdb_id, title, original_title, season, episode, plex_rating_key,
              torrent_name
         FROM media WHERE torrent_hash = ?
        ORDER BY plex_rating_key IS NOT NULL, id LIMIT 1`,
    )
    .get(torrentHash) as
    | {
        id: number;
        media_type: string;
        tmdb_id: number | null;
        title: string;
        original_title: string | null;
        season: number | null;
        episode: number | null;
        plex_rating_key: string | null;
        torrent_name: string | null;
      }
    | undefined;
  if (!row) return false;
  // Niciun rând nelegat — gata.
  if (row.plex_rating_key) return true;

  const { findPlexMovieLink, findPlexEpisodeLink } = await import("../services/plex-library");
  const link =
    row.media_type === "movie"
      ? // Calea reală de pe disk, ca legarea să ia calitatea versiunii corecte
        // când filmul există în Plex în mai multe versiuni.
        await findPlexMovieLink(
          { tmdbId: row.tmdb_id, titles: [row.title, row.original_title ?? row.title] },
          await contentPathForTorrent(torrentHash),
          row.torrent_name,
        )
      : row.media_type === "episode" && row.season != null && row.episode != null
        ? await findPlexEpisodeLink(
            // Pe rândurile de episod, tmdb_id e al SERIALULUI (vezi upsertMediaEntry).
            { tmdbId: row.tmdb_id, titles: [row.title] },
            row.season,
            row.episode,
          )
        : null;
  if (!link) return false;

  db.prepare(
    `UPDATE media SET plex_rating_key = ?, quality = ?, duration_ms = ?, plex_added_at = ?,
     updated_at = datetime('now') WHERE id = ?`,
  ).run(link.ratingKey, link.quality, link.durationMs, link.addedAt, row.id);
  return true;
}

// Calea de pe disk a unui torrent, din qBittorrent.
async function contentPathForTorrent(torrentHash: string): Promise<string | null> {
  const { qbitEnv } = await import("../qbit-config");
  const { url, user, pass } = qbitEnv();
  if (!user || !pass) return null;
  const { qbitContentPath } = await import("../qbit-client");
  return qbitContentPath(url, torrentHash, user, pass);
}

// Ce știe Plex despre versiunea NOASTRĂ a unui rând legat.
async function versionLinkForRow(
  item: PlexMetadataItem,
  row: { torrent_hash: string | null; torrent_name: string | null },
): Promise<PlexItemLink | null> {
  const { versionLinkFromItem } = await import("../services/plex-library");
  const contentPath = row.torrent_hash ? await contentPathForTorrent(row.torrent_hash) : null;
  return versionLinkFromItem(item, contentPath, row.torrent_name);
}

// Filmele legate, dar fără calitate: cu mai multe versiuni în Plex (4K + 1080p)
// nu ghicim care e a noastră. Reconcilierea obișnuită nu le vede (sunt
// legate), iar motivul eșecului e de obicei trecător (torrent încă absent din
// qBittorrent, versiune încă neanalizată de Plex).
export async function repairLinkedMovieQuality(maxAgeHours: number): Promise<number> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, title, plex_rating_key, torrent_hash, torrent_name
         FROM media
        WHERE media_type = 'movie'
          AND plex_rating_key IS NOT NULL
          AND quality IS NULL
          AND torrent_hash IS NOT NULL
          AND completed_at IS NOT NULL
          AND completed_at > datetime('now', ?)`,
    )
    .all(`-${maxAgeHours} hours`) as Array<{
    id: number;
    title: string;
    plex_rating_key: string;
    torrent_hash: string;
    torrent_name: string | null;
  }>;
  if (rows.length === 0) return 0;

  // Direct pe ratingKey: o cerere, fără riscul ca titlul să nimerească alt film.
  const { fetchPlexItemVersions } = await import("../services/plex-library");
  // COALESCE: la mai multe versiuni `addedAt` vine null — o atribuire directă
  // ar șterge data corectă a unui rând vechi.
  const update = db.prepare(
    `UPDATE media SET quality = ?, duration_ms = ?,
       plex_added_at = COALESCE(?, plex_added_at),
       updated_at = datetime('now') WHERE id = ?`,
  );
  let repaired = 0;
  for (const row of rows) {
    const item = await fetchPlexItemVersions(row.plex_rating_key);
    const link = item ? await versionLinkForRow(item, row) : null;
    if (!link?.quality) continue;
    update.run(link.quality, link.durationMs, link.addedAt, row.id);
    repaired++;
    console.log(`[media] Calitate completată pentru "${row.title}": ${link.quality}`);
  }
  return repaired;
}

interface SeasonPackMediaRow {
  id: number;
  media_type: string;
  parent_id: number | null;
  imdb_id: string | null;
  tmdb_id: number | null;
  title: string;
  original_title: string | null;
  literal_title: string | null;
  year: number | null;
  season: number | null;
  episode: number | null;
  overview_ro: string | null;
  genres: string;
  poster_path: string | null;
  tv_status: string | null;
  torrent_name: string | null;
  torrent_hash: string | null;
  filelist_id: number | null;
  category: number | null;
  category_name: string | null;
  size: number;
  freeleech: number;
  internal: number;
  save_path: string | null;
  is_season_pack: number;
  added_via: string;
  requested_by_user_id: number | null;
  completed_at: string | null;
  has_romanian_subtitle: number;
  has_romanian_audio: number;
  subtitle_source: string | null;
  subtitle_detail: string | null;
  subtitle_checked_at: string | null;
  subtitle_approximate: number;
  subtitle_report: string | null;
  delete_requested_at: string | null;
  delete_scheduled_at: string | null;
  delete_scheduled_by: number | null;
}

interface ReplaceableEpisode {
  id: number;
  episode: number;
  torrent_hash: string;
  torrent_name: string | null;
  plex_rating_key: string | null;
}

// Episoadele sezonului aflate fiecare pe torrentul lui (nu într-un alt pachet).
function singleEpisodeTorrents(
  row: Pick<SeasonPackMediaRow, "parent_id" | "season">,
  packHash: string,
): ReplaceableEpisode[] {
  if (row.parent_id == null) return [];
  const rows = getDb()
    .prepare(
      `SELECT id, episode, torrent_hash, torrent_name, plex_rating_key FROM media m
        WHERE parent_id = ? AND season = ? AND episode IS NOT NULL
          AND torrent_hash IS NOT NULL AND torrent_hash != ?
          AND (SELECT COUNT(*) FROM media o WHERE o.torrent_hash = m.torrent_hash) = 1`,
    )
    .all(row.parent_id, row.season, packHash) as unknown as ReplaceableEpisode[];
  return rows.filter((r) => parseSeasonEpisodeFromName(r.torrent_name ?? "")?.episode != null);
}

export interface PackReplacement {
  episode: number;
  quality: string | null;
  sizeBytes: number;
  addedBy: string | null;
  // Fereastra de hit and run (SQLite, UTC); null = a trecut.
  keptUntil: string | null;
  downloading: boolean;
}

// Ce ar înlocui un pachet de sezon — pentru confirmarea din wizard.
export function previewPackReplacements(tmdbId: number, season: number): PackReplacement[] {
  const db = getDb();
  const show = db
    .prepare("SELECT id FROM media WHERE media_type = 'tv_show' AND tmdb_id = ?")
    .get(tmdbId) as { id: number } | undefined;
  if (!show) return [];
  const read = db.prepare(
    `SELECT m.quality, m.size, m.completed_at, u.username FROM media m
       LEFT JOIN users u ON u.id = m.requested_by_user_id WHERE m.id = ?`,
  );
  return singleEpisodeTorrents({ parent_id: show.id, season }, "")
    .map((e) => {
      const r = read.get(e.id) as {
        quality: string | null;
        size: number | null;
        completed_at: string | null;
        username: string | null;
      };
      return {
        episode: e.episode,
        quality: versionQuality({ quality: r.quality, torrent_name: e.torrent_name }),
        sizeBytes: r.size ?? 0,
        addedBy: r.username,
        keptUntil: deleteDelay(e.torrent_hash)?.until ?? null,
        downloading: !r.completed_at,
      };
    })
    .sort((a, b) => a.episode - b.episode);
}

// Rândul episodului trece pe pachet; torrentul lui vechi intră la șters.
async function replaceWithPack(
  pack: SeasonPackMediaRow,
  packHash: string,
  old: ReplaceableEpisode,
  link: PlexItemLink,
): Promise<{ label: string; due: boolean; after: string }> {
  const { torrentDisplay } = await import("./torrent-display");
  const label = torrentDisplay(old.torrent_hash)?.label ?? old.torrent_name ?? "episod";
  const after = queueReplacedTorrent(old.torrent_hash, label, pack.parent_id);
  const due = sqliteUtcMs(after) <= Date.now();
  const sub = episodeSubtitleState(pack, pack.season!, old.episode);
  getDb()
    .prepare(
      `UPDATE media SET torrent_hash = ?, torrent_name = ?, filelist_id = ?, category = ?,
         category_name = ?, size = ?, freeleech = ?, internal = ?, save_path = ?,
         completed_at = ?, added_via = ?, requested_by_user_id = ?, is_season_pack = 0,
         plex_rating_key = ?, quality = ?, duration_ms = ?,
         has_romanian_subtitle = ?, has_romanian_audio = ?, subtitle_source = ?,
         subtitle_detail = ?, subtitle_checked_at = ?, subtitle_approximate = ?,
         subtitle_report = ?, source_url = NULL, delete_requested_at = NULL,
         delete_scheduled_at = NULL, delete_scheduled_by = NULL, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(
      packHash,
      pack.torrent_name,
      pack.filelist_id,
      pack.category,
      pack.category_name,
      pack.size,
      pack.freeleech,
      pack.internal,
      pack.save_path,
      pack.completed_at,
      pack.added_via,
      pack.requested_by_user_id,
      link.ratingKey,
      link.quality,
      link.durationMs,
      sub.hasRo,
      pack.has_romanian_audio,
      sub.source,
      sub.detail,
      pack.subtitle_checked_at,
      sub.approximate,
      sub.report,
      old.id,
    );
  return { label, due, after };
}

function replacedMessage(replaced: Array<{ label: string; due: boolean; after: string }>): string {
  const list = compactEpisodeList(
    replaced.map(({ label, due, after }) => ({
      label,
      note: (n) =>
        `${n > 1 ? "se șterg" : "se șterge"} ${due ? "acum" : `la ${formatDeleteTime(after)}`}`,
    })),
  );
  // Doar cu un termen de așteptare are sens „mai devreme”.
  const early = replaced.some((r) => !r.due) ? "; pe loc dacă nu mai sunt pe tracker" : "";
  return `Înlocuite de pachetul de sezon: ${list}${early}`;
}

// Câte episoade difuzate are sezonul, după TMDB — reperul pentru „Plex a
// terminat pachetul”. null = nu știm, iar apelantul acceptă ce e.
async function airedEpisodeCountForSeason(
  tmdbId: number | null,
  season: number,
): Promise<number | null> {
  if (tmdbId == null) return null;
  const { getTmdbAllSeasonsInternal } = await import("../tmdb/tmdb.functions");
  const schema = await getTmdbAllSeasonsInternal(tmdbId, [season]).catch(() => []);
  const found = schema.find((s) => s.seasonNumber === season);
  if (!found) return null;
  const aired = found.episodes.filter((e) => e.aired).length;
  return aired > 0 ? aired : null;
}

// Cât mai așteptăm indexarea unui pachet înainte să acceptăm ce s-a găsit.
// Peste prag, pachetul e chiar incomplet (8 din 10 episoade), iar insistența
// l-ar ține pe „Se procesează în Plex”.
const SEASON_PACK_INDEX_GRACE_MS = 2 * 60 * 60 * 1000;

// Legarea pachetelor de sezon: un rând nu poate purta N ratingKey-uri, deci
// pentru fiecare episod găsit în Plex clonăm rândul-pachet într-un rând de
// episod (sau actualizăm unul existent), apoi ștergem placeholder-ul.
//
// În două trepte: Plex indexează fișier cu fișier, deci o trecere găsește
// adesea 2–3 episoade din 10. Ștergerea pachetului la primul episod găsit
// oprea reîncercările, iar restul episoadelor rămâneau fără rând — invizibile
// în Bibliotecă și redescărcate de urmărire. Acum fiecare trecere sincronizează
// ce a găsit (idempotent), iar pachetul se șterge doar la sezon complet sau
// după fereastra de grație; până atunci întoarcem false.
export async function resolveSeasonPackPlexLinks(torrentHash: string): Promise<boolean> {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT * FROM media WHERE torrent_hash = ? AND media_type = 'episode'
       AND episode IS NULL AND is_season_pack = 1`,
    )
    .get(torrentHash) as SeasonPackMediaRow | undefined;
  if (!row || row.season == null) return false;

  const { findPlexSeasonLinks } = await import("../services/plex-library");
  const completedMs = row.completed_at ? sqliteUtcMs(row.completed_at) : null;
  const graceExpired = completedMs == null || Date.now() - completedMs > SEASON_PACK_INDEX_GRACE_MS;

  // Un pachet poate acoperi mai multe sezoane („S01-S03”); complet înseamnă
  // fiecare sezon complet.
  const found: Array<{ season: number; episodeNum: number; link: PlexItemLink }> = [];
  const missingSeasons: string[] = [];
  const covered = coveredByRow({
    season: row.season,
    episode: null,
    torrentName: row.torrent_name,
  });
  for (const { season } of covered) {
    const links = await findPlexSeasonLinks({ tmdbId: row.tmdb_id, titles: [row.title] }, season);
    const size = links?.size ?? 0;
    for (const [episodeNum, link] of links ?? []) found.push({ season, episodeNum, link });
    const expected = size === 0 ? null : await airedEpisodeCountForSeason(row.tmdb_id, season);
    if (size === 0 || (expected != null && size < expected)) {
      missingSeasons.push(`S${season}: ${size}/${expected ?? "?"}`);
    }
  }
  if (found.length === 0) return false;

  // Un pachet de un singur sezon ia locul episoadelor descărcate separat —
  // doar după ce Plex vede copia lor din pachet.
  // Din wizard (confirmat acolo) sau din urmărire (automat, anunțat prin push);
  // cele adăugate manual nu șterg nimic.
  // Un pachet care urmează să fie șters nu ia locul nimănui.
  const replaceable =
    covered.length === 1 &&
    !row.delete_requested_at &&
    (row.added_via === "wizard" || row.added_via === "auto")
      ? singleEpisodeTorrents(row, torrentHash)
      : [];
  let inPack: Map<number, PlexItemLink> | null = null;
  if (replaceable.length > 0) {
    const contentPath = await contentPathForTorrent(torrentHash);
    // Un torrent fără folder propriu are drept cale toată biblioteca de
    // seriale — s-ar potrivi orice episod.
    const { isInsideMediaRoot } = await import("../filelist/disk-cleanup");
    if (contentPath && isInsideMediaRoot(contentPath)) {
      const show = { tmdbId: row.tmdb_id, titles: [row.title] };
      inPack = await findPlexSeasonLinks(show, row.season, contentPath);
    }
    const waiting = replaceable.filter((r) => !inPack?.has(r.episode)).length;
    if (waiting > 0) missingSeasons.push(`${waiting} episoade de înlocuit`);
  }
  const isComplete = missingSeasons.length === 0 || graceExpired;

  const insert = db.prepare(
    `INSERT INTO media (
      media_type, parent_id, imdb_id, tmdb_id, title, original_title, literal_title,
      year, season, episode, overview_ro, genres, poster_path, tv_status,
      plex_rating_key, plex_added_at, torrent_name, torrent_hash, filelist_id, category,
      category_name, size, freeleech, internal, save_path, is_season_pack, added_via,
      requested_by_user_id, completed_at, has_romanian_subtitle, has_romanian_audio,
      subtitle_source, subtitle_detail, subtitle_checked_at, subtitle_approximate,
      subtitle_report, quality, duration_ms
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const updateExisting = db.prepare(
    `UPDATE media SET plex_rating_key = ?, quality = ?, duration_ms = ?, plex_added_at = ?,
     updated_at = datetime('now') WHERE id = ?`,
  );
  // `parent_id IS ?`: `= NULL` nu se potrivește niciodată, deci am fi reinserat
  // aceleași episoade la fiecare trecere.
  const findExisting = db.prepare(
    `SELECT id, torrent_hash, plex_rating_key FROM media
      WHERE parent_id IS ? AND season = ? AND episode = ? AND id != ?`,
  );
  // După cheia reală de unicitate (`plex_rating_key` UNIQUE): un episod poate
  // exista deja sub alt părinte (descărcat separat). Fără asta, INSERT-ul ar
  // arunca și ar rupe bucla, lăsând restul episoadelor nelegate.
  const findByRatingKey = db.prepare(
    `SELECT id, torrent_hash, plex_rating_key FROM media WHERE plex_rating_key = ?`,
  );

  let inserted = 0;
  const replaced: Array<Awaited<ReturnType<typeof replaceWithPack>>> = [];
  for (const { season, episodeNum, link } of found) {
    const existing = (findExisting.get(row.parent_id, season, episodeNum, row.id) ??
      findByRatingKey.get(link.ratingKey)) as
      { id: number; torrent_hash: string | null; plex_rating_key: string | null } | undefined;
    const old = replaceable.find((r) => r.episode === episodeNum);
    if (old) {
      const own = inPack?.get(episodeNum);
      if (own) replaced.push(await replaceWithPack(row, torrentHash, old, own));
      // Încă nelegat: se leagă ca înainte, dar rămâne pe torrentul lui.
      else if (!old.plex_rating_key)
        updateExisting.run(link.ratingKey, link.quality, link.durationMs, link.addedAt, old.id);
      continue;
    }
    if (existing) {
      // Rândul deja al pachetului nu se rescrie: cât există și fișierul vechi,
      // Plex îi poate da calitatea aceluia.
      if (existing.torrent_hash === torrentHash && existing.plex_rating_key === link.ratingKey)
        continue;
      updateExisting.run(link.ratingKey, link.quality, link.durationMs, link.addedAt, existing.id);
      continue;
    }
    const sub = episodeSubtitleState(row, season, episodeNum);
    insert.run(
      row.media_type,
      row.parent_id,
      row.imdb_id,
      row.tmdb_id,
      row.title,
      row.original_title,
      row.literal_title,
      row.year,
      season,
      episodeNum,
      row.overview_ro,
      row.genres,
      row.poster_path,
      row.tv_status,
      link.ratingKey,
      link.addedAt,
      row.torrent_name,
      row.torrent_hash,
      row.filelist_id,
      row.category,
      row.category_name,
      row.size,
      row.freeleech,
      row.internal,
      row.save_path,
      // 0, nu row.is_season_pack: rândul e un episod concret (cu 1 moștenit,
      // notificările îl numeau „Sezonul N”). Pachetul se vede din torrent_name.
      0,
      row.added_via,
      row.requested_by_user_id,
      row.completed_at,
      sub.hasRo,
      row.has_romanian_audio,
      sub.source,
      sub.detail,
      row.subtitle_checked_at,
      sub.approximate,
      sub.report,
      link.quality,
      link.durationMs,
    );
    inserted++;
  }

  if (replaced.length > 0) {
    const { logActivity } = await import("../activity-log");
    await logActivity(
      "title_delete",
      replacedMessage(replaced),
      { torrentHash, action: "replaced" },
      // Automat: nimeni n-a confirmat, deci anunțăm.
      row.added_via === "auto" ? { title: "♻️ Episoade înlocuite", url: "/biblioteca" } : undefined,
    );
    const { pokeWatcher } = await import("../watcher/poke");
    pokeWatcher("scheduled-delete");
  }

  // Detaliile episoadelor tocmai create — doar dacă s-au creat rânduri (o
  // trecere fără nimic nou n-are ce cere de la TMDB).
  if (inserted > 0) {
    const { syncEpisodeDetailsForShow } = await import("./show-watch");
    syncEpisodeDetailsForShow(row.parent_id);
  }

  // Ștergerea cerută pentru pachet trece pe episoadele lui — altfel se
  // pierdea odată cu rândul-pachet.
  db.prepare(
    `UPDATE media SET (delete_requested_at, delete_scheduled_at, delete_scheduled_by) =
       (SELECT delete_requested_at, delete_scheduled_at, delete_scheduled_by FROM media WHERE id = ?)
      WHERE torrent_hash = ? AND id != ?`,
  ).run(row.id, torrentHash, row.id);

  // Fără niciun episod pe el, rândul-pachet e singura urmă a torrentului.
  const hasOwnRows = db
    .prepare("SELECT 1 FROM media WHERE torrent_hash = ? AND id != ?")
    .get(torrentHash, row.id);
  if (!isComplete || !hasOwnRows) {
    // Pachetul rămâne ca marcaj „încă se indexează”: urmărirea nu descarcă
    // individual episoadele care vin din el, iar reconcilierea îl reia.
    console.log(
      `[media] Pachet "${row.title}": încă se indexează în Plex (${missingSeasons.join(", ")}) — reiau`,
    );
    return false;
  }

  db.prepare("DELETE FROM media WHERE id = ?").run(row.id);
  return true;
}
