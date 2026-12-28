// Citirea stării discurilor pentru disk-health.ts, doar I/O asincron: un disc
// mort nu trebuie să blocheze serverul.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { uptime } from "node:os";
import { DISK_MOUNTS } from "./host-rates";
import {
  DISK_BLOCK_MESSAGE,
  DISK_DEVICES,
  diskIssues,
  issueText,
  parseMounts,
  plexStaleDisks,
  realMount,
  type DiskIssue,
} from "./disk-health";
import { readPlexMountInfo } from "./plex-mounts.server";

const TTL_MS = 5000;
const PROBE_TIMEOUT_MS = 8000;

// O singură sondă în curs per montare: pe un disc agățat s-ar aduna.
const probes = new Map<string, Promise<unknown>>();

async function triggerAutomount(mount: string): Promise<void> {
  let probe = probes.get(mount);
  if (!probe) {
    probe = readdir(mount)
      .catch(() => {})
      .finally(() => probes.delete(mount));
    probes.set(mount, probe);
  }
  await Promise.race([probe, new Promise((r) => setTimeout(r, PROBE_TIMEOUT_MS).unref())]);
}

const readMounts = async () => parseMounts(await readFile("/proc/self/mounts", "utf8"));

const JOB_MOUNTS = { ssd: "/media/ssd2tb", hdd: "/media/hddextern" } as const;

// Între montare și repornirea Plex aplicația rămâne blocată: o scanare ar vedea
// încă folderul gol. Din DB, ca să ajungă la ambele copii ale modulului.
async function recoveryIssues(broken: DiskIssue[]): Promise<DiskIssue[]> {
  const out: DiskIssue[] = [];
  try {
    const { getDb } = await import("../db");
    const db = getDb();
    for (const [service, mount] of Object.entries(JOB_MOUNTS)) {
      const job = db
        .prepare(
          "SELECT id, status, started_at FROM service_jobs WHERE service = ? ORDER BY id DESC LIMIT 1",
        )
        .get(service) as { id: number; status: string; started_at: string } | undefined;
      if (!job || job.status === "ok" || broken.some((i) => i.mount === mount)) continue;
      // Jobul de dinainte de pornirea serverului nu mai contează: Plex a pornit
      // din nou (un job întrerupt primește `finished_at` abia după boot).
      if (Date.parse(job.started_at) < Date.now() - uptime() * 1000) continue;
      const label = DISK_MOUNTS.find((d) => d.mount === mount)!.label;
      if (job.status === "running") {
        out.push({ mount, label, kind: "recovering" });
        continue;
      }
      const restarted = db
        .prepare("SELECT 1 FROM service_jobs WHERE service = 'plex' AND status = 'ok' AND id > ?")
        .get(job.id);
      if (!restarted) out.push({ mount, label, kind: "plex" });
    }
  } catch (e) {
    console.warn("[disk-health] Starea montărilor din aplicație nu s-a putut citi:", e);
  }
  return out;
}

// Ce vede Plex, pentru discurile care aici sunt în regulă.
async function plexViewIssues(known: DiskIssue[]): Promise<DiskIssue[]> {
  const plex = await readPlexMountInfo();
  if (!plex) return [];
  const host = await readFile("/proc/self/mountinfo", "utf8");
  return plexStaleDisks(host, plex).filter((i) => !known.some((k) => k.mount === i.mount));
}

async function check(): Promise<DiskIssue[]> {
  try {
    let mounts = await readMounts();
    const pending = DISK_MOUNTS.filter(
      (d) =>
        !realMount(mounts, d.mount) &&
        mounts.some((m) => m.mount === d.mount) &&
        // Fără disc, sonda ar aștepta degeaba la fiecare verificare.
        existsSync(DISK_DEVICES[d.mount]),
    );
    if (pending.length > 0) {
      await Promise.all(pending.map((d) => triggerAutomount(d.mount)));
      mounts = await readMounts();
    }
    const { readSmart } = await import("./host-sensors.server");
    const broken = diskIssues({
      mounts,
      deviceExists: (name) => existsSync(`/sys/class/block/${name}`),
      // Numele nvme0/nvme1 se pot inversa între porniri: un fișier SMART de
      // dinainte de boot poate fi al altui disc.
      smart: Object.fromEntries(
        Object.entries(await readSmart()).filter(
          ([, s]) => s.checkedAt >= Date.now() - uptime() * 1000,
        ),
      ),
    });
    const known = [...broken, ...(await recoveryIssues(broken))];
    return [...known, ...(await plexViewIssues(known))];
  } catch (e) {
    // Fără date nu blocăm: o eroare de citire n-ar mai lăsa pe nimeni în aplicație.
    console.warn("[disk-health] Starea discurilor nu s-a putut citi:", e);
    return [];
  }
}

let cache: { at: number; value: Promise<DiskIssue[]> } | null = null;

export function getDiskIssues(fresh = false): Promise<DiskIssue[]> {
  if (fresh || !cache || Date.now() - cache.at > TTL_MS) cache = { at: Date.now(), value: check() };
  return cache.value;
}

export async function getDiskProblems(): Promise<string[]> {
  return (await getDiskIssues()).map(issueText);
}

export async function disksBroken(): Promise<boolean> {
  return (await getDiskProblems()).length > 0;
}

export async function assertDisksOk(): Promise<void> {
  if (await disksBroken()) throw new Error(DISK_BLOCK_MESSAGE);
}
