import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "faikkitbox-test-"));
const dbFile = join(dir, "test.db");
process.env.FAIKKITBOX_DB_PATH = dbFile;

let display: typeof import("./torrent-display");
let db: ReturnType<(typeof import("../db"))["getDb"]>;

beforeAll(async () => {
  db = (await import("../db")).getDb();
  if (db.location() !== dbFile) {
    throw new Error(`Testul a deschis altă bază decât cea temporară: ${db.location()}`);
  }
  display = await import("./torrent-display");
});

beforeEach(() => db.exec("DELETE FROM media"));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function movie(hash: string, tmdbId: number, quality: string | null, torrentName: string) {
  db.prepare(
    `INSERT INTO media (media_type, tmdb_id, title, year, quality, torrent_name, torrent_hash)
     VALUES ('movie', ?, 'Dune', 2024, ?, ?, ?)`,
  ).run(tmdbId, quality, torrentName, hash);
}

describe("torrentVersionLabel", () => {
  it("un film cu o singură versiune rămâne fără calitate", () => {
    movie("a", 1, "1080p", "Dune.1080p");
    expect(display.torrentVersionLabel("a")).toBe("Dune (2024)");
  });

  it("cu două versiuni, fiecare își spune calitatea", () => {
    movie("a", 1, "1080p", "Dune.1080p");
    movie("b", 1, null, "Dune.2160p.HDR");
    expect(display.torrentVersionLabel("a")).toBe("Dune (2024) [1080p]");
    expect(display.torrentVersionLabel("b")).toBe("Dune (2024) [4K HDR]");
  });

  it("torrent necunoscut → null", () => {
    expect(display.torrentVersionLabel("x")).toBeNull();
  });
});
