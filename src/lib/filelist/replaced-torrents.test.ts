import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "faikkit-replaced-"));
process.env.FAIKKITBOX_DB_PATH = join(dir, "test.db");

const unregistered = new Set<string>();
const deletedFromQbit: string[] = [];
const completedAt = new Map<string, number>();

// Fără discuri reale (ex. în CI) garda ar refuza ștergerea.
vi.mock("../services/disk-health.server", () => ({ assertDisksOk: async () => {} }));
vi.mock("../services/qbit-tracker-check", () => ({
  isUnregistered: async (hash: string) => unregistered.has(hash),
}));
vi.mock("../qbit-config", () => ({ qbitEnv: () => ({ url: "x", user: "u", pass: "p" }) }));
vi.mock("../qbit-client", () => ({
  qbitLogin: async () => {},
  qbitTorrentRootPath: async () => null,
  qbitCompletedAt: async (_url: string, hash: string) => completedAt.get(hash) ?? null,
  qbitPostForm: async (
    _url: string,
    _path: string,
    _user: string,
    _pass: string,
    form: { hashes: string },
  ) => {
    deletedFromQbit.push(form.hashes);
    return { ok: true };
  },
}));
vi.mock("../plex-refresh", () => ({
  refreshPlexLibraryAndEmptyTrash: async () => {},
  refreshPlexLibrariesAndEmptyTrash: async () => {},
}));
vi.mock("../activity-log", () => ({ logActivity: async () => {} }));

const { getDb } = await import("../db");
const { runDueDeletions, deleteReplacedNow } = await import("./delete-title");

const queue = (hash: string, after: string) =>
  getDb()
    .prepare("INSERT INTO replaced_torrents VALUES (?, ?, datetime('now', ?), NULL)")
    .run(hash, hash, after);
const left = () => getDb().prepare("SELECT torrent_hash FROM replaced_torrents ORDER BY 1").all();

beforeAll(() => {
  expect(getDb().location()).toBe(process.env.FAIKKITBOX_DB_PATH);
});
beforeEach(() => {
  getDb().exec("DELETE FROM replaced_torrents");
  unregistered.clear();
  completedAt.clear();
  deletedFromQbit.length = 0;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("torrentele înlocuite de un pachet", () => {
  it("sub 48h: se șterge pe loc doar cel scos de pe tracker", async () => {
    queue("gone", "+10 hours");
    queue("kept", "+10 hours");
    unregistered.add("gone");

    await runDueDeletions();

    expect(deletedFromQbit).toEqual(["gone"]);
    expect(left()).toEqual([{ torrent_hash: "kept" }]);
  });

  it("după termen se șterge oricum", async () => {
    queue("old", "-1 minutes");
    await runDueDeletions();
    expect(deletedFromQbit).toEqual(["old"]);
    expect(left()).toEqual([]);
  });

  it("„Șterge acum”: doar ce e la înlocuite, chiar și sub 48h", async () => {
    queue("kept", "+10 hours");
    await expect(deleteReplacedNow("altul", "admin")).rejects.toThrow();
    expect(deletedFromQbit).toEqual([]);
    await deleteReplacedNow("kept", "admin");
    expect(deletedFromQbit).toEqual(["kept"]);
    expect(left()).toEqual([]);
  });

  it("terminat abia după înlocuire: se amână până la 48h de la finalizare", async () => {
    queue("late", "-1 hours");
    completedAt.set("late", Date.now() - 3600_000);
    await runDueDeletions();
    expect(deletedFromQbit).toEqual([]);
    expect(left()).toHaveLength(1);
    await runDueDeletions(Date.now() + 48 * 3600_000);
    expect(deletedFromQbit).toEqual(["late"]);
  });
});
