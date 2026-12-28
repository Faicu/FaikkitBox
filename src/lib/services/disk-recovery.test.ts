import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiskIssue } from "./disk-health";

const issues: DiskIssue[] = [];
const startServiceJob = vi.fn(async (..._a: unknown[]) => 1);

vi.mock("./disk-health.server", () => ({ getDiskIssues: async () => issues }));
vi.mock("node:fs", async (o) => ({
  ...(await o<typeof import("node:fs")>()),
  existsSync: () => true,
}));
vi.mock("../system/service-jobs", () => ({ startServiceJob, JobRejected: class extends Error {} }));

const { runDiskAction, isDiskErrorLine } = await import("./disk-recovery.server");
const { jobSteps } =
  await vi.importActual<typeof import("../system/service-jobs")>("../system/service-jobs");

const SSD: DiskIssue = { mount: "/media/ssd2tb", label: "M.2 2TB", kind: "missing" };

beforeEach(() => {
  issues.length = 0;
  startServiceJob.mockClear();
});

describe("meniul de discuri", () => {
  it("arată erorile de disc, nu rândurile normale de pornire", () => {
    expect(isDiskErrorLine("nvme nvme0: Device not ready; aborting reset, CSTS=0x1")).toBe(true);
    expect(isDiskErrorLine("nvme 0000:01:00.0: probe with driver nvme failed")).toBe(true);
    expect(isDiskErrorLine("nvme nvme0: 16/0/0 default/read/poll queues")).toBe(false);
    expect(isDiskErrorLine("sd 0:0:0:0: [sda] Write Protect is off")).toBe(false);
  });

  it("refuză orice acțiune când discurile sunt sănătoase", async () => {
    for (const a of ["mount-ssd", "mount-hdd", "restart-plex", "reboot"] as const)
      expect((await runDiskAction(a, "test")).ok).toBe(false);
    expect(startServiceJob).not.toHaveBeenCalled();
  });

  it("montează doar discul care lipsește", async () => {
    issues.push(SSD);
    expect((await runDiskAction("mount-hdd", "test")).ok).toBe(false);
    expect((await runDiskAction("mount-ssd", "test")).ok).toBe(true);
    expect(startServiceJob).toHaveBeenCalledWith("ssd", "restart");
  });

  it("montează prin systemd, verifică, apoi repornește Plex", () => {
    const argv = jobSteps("ssd", "restart")!.map((s) => ("argv" in s ? s.argv.join(" ") : ""));
    expect(argv[0]).toBe("sudo -n /usr/bin/systemctl start media-ssd2tb.mount");
    expect(argv[1]).toBe("/usr/bin/systemctl is-active media-ssd2tb.mount");
    expect(argv[2]).toMatch(/compose .* restart$/);
  });
});
