import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "faikkit-settle-"));
process.env.FAIKKITBOX_DB_PATH = join(dir, "test.db");

const { getDb } = await import("../db");
const { upsertMediaEntry } = await import("./media");
const { setMovieWatchCore, listWantedMoviesCore } = await import("./movie-watch");

const watch = (tmdbId: number) =>
  setMovieWatchCore({
    tmdbId,
    enabled: true,
    quality: "4K HDR",
    fallbackQuality: "1080p",
    title: "Film",
  });
const download = (tmdbId: number, name: string) =>
  upsertMediaEntry({
    mediaType: "movie",
    imdbId: null,
    tmdbId,
    title: "Film",
    torrentHash: `${tmdbId}-${name}`,
    torrentName: name,
    addedVia: "wizard",
  });
const wanted = (tmdbId: number) => listWantedMoviesCore().find((m) => m.tmdbId === tmdbId);
const fallbackOf = (mediaId: number) =>
  (
    getDb()
      .prepare("SELECT auto_download_fallback_quality AS q FROM media WHERE id = ?")
      .get(mediaId) as { q: string | null }
  ).q;

beforeAll(() => {
  expect(getDb().location()).toBe(process.env.FAIKKITBOX_DB_PATH);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("urmărirea unui film descărcat pe alt drum", () => {
  it("se stinge la calitatea așteptată", async () => {
    await watch(1);
    download(1, "Film.2160p.HDR");
    expect(wanted(1)).toBeUndefined();
  });

  it("la calitatea de rezervă așteaptă în continuare, fără rezervă", async () => {
    await watch(2);
    download(2, "Film.1080p");
    expect(fallbackOf(wanted(2)!.mediaId)).toBeNull();
  });

  it("se poate opri și când filmul există deja la altă calitate", async () => {
    await watch(3);
    download(3, "Film.720p");
    await setMovieWatchCore({ tmdbId: 3, enabled: false });
    expect(wanted(3)).toBeUndefined();
  });

  it("un film deținut se poate urmări doar la altă calitate", async () => {
    download(4, "Film.1080p");
    await expect(
      setMovieWatchCore({ tmdbId: 4, enabled: true, quality: "1080p", title: "Film" }),
    ).rejects.toThrow("Ai deja filmul la 1080p");
    await watch(4);
    expect(fallbackOf(wanted(4)!.mediaId)).toBeNull();
  });
});
