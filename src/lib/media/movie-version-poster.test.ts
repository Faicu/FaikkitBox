import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "faikkit-poster-"));
process.env.FAIKKITBOX_DB_PATH = join(dir, "test.db");

const { getDb } = await import("../db");
const { upsertMediaEntry } = await import("./media");

const add = (hash: string, tmdbId: number, posterPath: string) => {
  const id = upsertMediaEntry({
    mediaType: "movie",
    imdbId: null,
    tmdbId,
    title: "Film",
    posterPath,
    torrentHash: hash,
    torrentName: `${hash}.1080p`,
    addedVia: "wizard",
  });
  const row = getDb().prepare("SELECT poster_path FROM media WHERE id = ?").get(id);
  return (row as { poster_path: string }).poster_path;
};

beforeAll(() => {
  expect(getDb().location()).toBe(process.env.FAIKKITBOX_DB_PATH);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("posterul unei versiuni noi", () => {
  it("îl preia pe al versiunii existente a aceluiași film", () => {
    expect(add("a", 1, "ro.jpg")).toBe("ro.jpg");
    expect(add("b", 1, "en.jpg")).toBe("ro.jpg");
  });

  it("alt film își păstrează posterul", () => {
    expect(add("c", 2, "alt.jpg")).toBe("alt.jpg");
  });
});
