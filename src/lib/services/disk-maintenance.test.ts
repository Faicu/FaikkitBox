import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.FAIKKITBOX_DB_PATH = join(mkdtempSync(join(tmpdir(), "fkb-")), "t.db");

// Toate discurile sănătoase: rămân doar problemele din montările din aplicație.
vi.mock("./disk-health", async (o) => ({
  ...(await o<typeof import("./disk-health")>()),
  diskIssues: () => [],
}));

vi.mock("./plex-mounts.server", () => ({ readPlexMountInfo: async () => null }));

const { getDb } = await import("../db");
const { getDiskIssues } = await import("./disk-health.server");

const job = (service: string, status: string) =>
  getDb()
    .prepare(
      "INSERT INTO service_jobs (service, kind, status, started_at, finished_at) VALUES (?, 'restart', ?, ?, ?)",
    )
    .run(service, status, new Date().toISOString(), new Date().toISOString());
const kinds = async () => (await getDiskIssues(true)).map((i) => i.kind);

describe("blocarea în timpul montării", () => {
  afterAll(() =>
    rmSync(dirname(process.env.FAIKKITBOX_DB_PATH!), { recursive: true, force: true }),
  );
  beforeAll(() => expect(getDb().location()).toBe(process.env.FAIKKITBOX_DB_PATH));

  it("un job de dinainte de pornirea serverului nu blochează", async () => {
    getDb()
      .prepare(
        "INSERT INTO service_jobs (service, kind, status, started_at, finished_at) VALUES ('hdd', 'restart', 'interrupted', '2000-01-01T00:00:00Z', ?)",
      )
      .run(new Date().toISOString());
    expect(await kinds()).toEqual([]);
  });

  it("ține până reușește un restart Plex", async () => {
    job("ssd", "running");
    expect(await kinds()).toEqual(["recovering"]);
    getDb().prepare("UPDATE service_jobs SET status = 'failed'").run();
    expect(await kinds()).toEqual(["plex"]);
    job("plex", "ok");
    expect(await kinds()).toEqual([]);
  });
});
