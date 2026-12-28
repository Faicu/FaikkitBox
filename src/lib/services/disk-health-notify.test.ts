import { describe, expect, it, vi } from "vitest";

const logActivity = vi.fn(async (..._a: unknown[]) => {});
vi.mock("../activity-log", () => ({ logActivity }));
vi.mock("./disk-health.server", () => ({ getDiskProblems: async () => ["M.2 Bază: doar-citire"] }));
// Jurnal care nu se mai scrie: citirea nu găsește nicio notificare anterioară.
vi.mock("../db", () => ({ getDb: () => ({ prepare: () => ({ get: () => undefined }) }) }));

describe("notificarea de disc", () => {
  it("pleacă o singură dată, chiar dacă jurnalul nu se scrie", async () => {
    const { checkDiskHealth } = await import("./disk-health-notify");
    for (let i = 0; i < 4; i++) await checkDiskHealth();
    expect(logActivity).toHaveBeenCalledTimes(1);
  });
});
