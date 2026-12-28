import { describe, expect, it, vi } from "vitest";

const readdir = vi.fn(async () => []);
vi.mock("node:fs/promises", async (o) => ({
  ...(await o<typeof import("node:fs/promises")>()),
  readdir,
  readFile: async () => "systemd-1 /media/hddextern autofs rw 0 0\n",
}));
vi.mock("node:fs", async (o) => ({
  ...(await o<typeof import("node:fs")>()),
  existsSync: () => false,
}));
vi.mock("./host-sensors.server", () => ({ readSmart: async () => ({}) }));
vi.mock("./plex-mounts.server", () => ({ readPlexMountInfo: async () => null }));
vi.mock("../db", () => ({ getDb: () => ({ prepare: () => ({ get: () => undefined }) }) }));

describe("HDD extern scos", () => {
  it("se raportează fără să se încerce montarea", async () => {
    const { getDiskProblems } = await import("./disk-health.server");
    expect(await getDiskProblems()).toContain("HDD Extern: nu e montat");
    expect(readdir).not.toHaveBeenCalled();
  });
});
