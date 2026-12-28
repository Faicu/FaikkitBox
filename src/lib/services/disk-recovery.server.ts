// Raportul și acțiunile meniului de rezolvare a discurilor (pagina Sistem).

import { spawn, execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { DISK_MOUNTS } from "./host-rates";
import { issueText } from "./disk-health";
import { getDiskIssues } from "./disk-health.server";
import { diskStep, type DiskAction, type DiskStep } from "./disk-recovery-plan";

const DEVICES: Record<string, string> = {
  "/media/ssd2tb": "/dev/disk/by-id/nvme-XPG_GAMMIX_S70_BLADE_2P2929A4H5HE",
  "/media/hddextern": "/dev/disk/by-id/wwn-0x50014ee211be11fd",
};

export interface DiskReport {
  disks: Array<{ label: string; problem: string | null }>;
  steps: Array<DiskStep & { problem: string }>;
}

export async function diskReport(): Promise<DiskReport> {
  const issues = await getDiskIssues(true);
  return {
    disks: DISK_MOUNTS.map(({ mount, label }) => {
      const issue = issues.find((i) => i.mount === mount);
      return { label, problem: issue ? issueText(issue) : null };
    }),
    steps: issues.map((i) => ({
      ...diskStep(i, !DEVICES[i.mount] || existsSync(DEVICES[i.mount])),
      problem: issueText(i),
    })),
  };
}

// Doar rândurile cu probleme: kernelul pomenește discurile și la o pornire normală.
const ERROR_LINE =
  /I\/O error|EXT4-fs (error|warning)|(nvme|\bsd[a-z]\b|ntfs|\busb\b).*(error|fail|timeout|reset|abort|not ready|giving up|offline|disconnect)/i;

export const isDiskErrorLine = (line: string) => ERROR_LINE.test(line);

export function diskErrorLines(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile(
      "sudo",
      ["-n", "/usr/bin/journalctl", "-k", "-b", "0", "--no-pager"],
      { timeout: 15_000, maxBuffer: 32_000_000 },
      (err, stdout) => {
        if (err) reject(new Error("Jurnalul sistemului nu s-a putut citi"));
        else resolve(stdout.split("\n").filter(isDiskErrorLine).slice(-40));
      },
    );
  });
}

// Repornirea se permite doar când serverul confirmă o problemă. Jurnalul e
// „dacă se poate”: cu discul de sistem pe doar-citire n-ar mai reporni nimic.
async function reboot(who: string): Promise<void> {
  try {
    const { logActivity } = await import("../activity-log");
    await logActivity("service_restart", `${who} a repornit serverul din meniul de discuri`, {
      service: "ubuntu",
      kind: "restart",
    });
  } catch (e) {
    console.warn("[disk-recovery] Repornirea nu s-a putut scrie în jurnal:", e);
  }
  // Ca răspunsul să ajungă la pagină înainte să cadă totul.
  setTimeout(() => {
    spawn("sudo", ["-n", "/usr/bin/systemctl", "reboot"], { stdio: "ignore" }).on("error", (e) =>
      console.warn("[disk-recovery] Repornirea a eșuat:", e),
    );
  }, 3000);
}

export async function runDiskAction(
  action: DiskAction,
  who: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const issues = await getDiskIssues(true);
  // Aceeași regulă ca butoanele din meniu, reverificată: starea se poate schimba.
  const offered = issues.some((i) =>
    diskStep(i, !DEVICES[i.mount] || existsSync(DEVICES[i.mount])).actions.includes(action),
  );
  if (!offered) return { ok: false, error: "Acțiunea nu mai e necesară — reîncarcă starea." };

  if (action === "reboot") {
    await reboot(who);
    return { ok: true };
  }
  const { startServiceJob, JobRejected } = await import("../system/service-jobs");
  const service = action === "mount-ssd" ? "ssd" : action === "mount-hdd" ? "hdd" : "plex";
  try {
    await startServiceJob(service, "restart");
    await getDiskIssues(true);
    return { ok: true };
  } catch (e) {
    if (e instanceof JobRejected) return { ok: false, error: e.message };
    throw e;
  }
}
