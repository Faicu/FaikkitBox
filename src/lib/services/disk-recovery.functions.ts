import { createServerFn } from "@tanstack/react-start";
import type { DiskAction } from "./disk-recovery-plan";
import type { DiskReport } from "./disk-recovery.server";

const ACTIONS: DiskAction[] = ["mount-ssd", "mount-hdd", "restart-plex", "reboot"];

export const getDiskReport = createServerFn({ method: "GET" }).handler(
  async (): Promise<DiskReport> => {
    const { requireAdmin } = await import("../auth/admin.server");
    await requireAdmin();
    const { diskReport } = await import("./disk-recovery.server");
    return diskReport();
  },
);

export const getDiskErrors = createServerFn({ method: "GET" }).handler(
  async (): Promise<string[]> => {
    const { requireAdmin } = await import("../auth/admin.server");
    await requireAdmin();
    const { diskErrorLines } = await import("./disk-recovery.server");
    return diskErrorLines();
  },
);

export const startDiskAction = createServerFn({ method: "POST" })
  .validator((data: { action: DiskAction }) => {
    if (!ACTIONS.includes(data.action)) throw new Error("Acțiune necunoscută");
    return data;
  })
  .handler(async ({ data }) => {
    const { requireAdmin } = await import("../auth/admin.server");
    const session = await requireAdmin();
    const { runDiskAction } = await import("./disk-recovery.server");
    return runDiskAction(data.action, session.data.username ?? "Adminul");
  });
