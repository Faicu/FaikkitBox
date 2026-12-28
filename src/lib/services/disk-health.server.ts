// Citirea stării discurilor pentru disk-health.ts, doar I/O asincron: un disc
// mort nu trebuie să blocheze serverul.

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { DISK_MOUNTS } from "./host-rates";
import { DISK_BLOCK_MESSAGE, diskProblems, parseMounts, realMount } from "./disk-health";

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

async function check(): Promise<string[]> {
  try {
    let mounts = await readMounts();
    const pending = DISK_MOUNTS.filter(
      (d) => !realMount(mounts, d.mount) && mounts.some((m) => m.mount === d.mount),
    );
    if (pending.length > 0) {
      await Promise.all(pending.map((d) => triggerAutomount(d.mount)));
      mounts = await readMounts();
    }
    const { readSmart } = await import("./host-sensors.server");
    return diskProblems({
      mounts,
      deviceExists: (name) => existsSync(`/sys/class/block/${name}`),
      smart: await readSmart(),
    });
  } catch (e) {
    // Fără date nu blocăm: o eroare de citire n-ar mai lăsa pe nimeni în aplicație.
    console.warn("[disk-health] Starea discurilor nu s-a putut citi:", e);
    return [];
  }
}

let cache: { at: number; value: Promise<string[]> } | null = null;

export function getDiskProblems(): Promise<string[]> {
  if (!cache || Date.now() - cache.at > TTL_MS) cache = { at: Date.now(), value: check() };
  return cache.value;
}

export async function disksBroken(): Promise<boolean> {
  return (await getDiskProblems()).length > 0;
}

export async function assertDisksOk(): Promise<void> {
  if (await disksBroken()) throw new Error(DISK_BLOCK_MESSAGE);
}
