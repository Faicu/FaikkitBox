// Când un disc are probleme, aplicația se blochează (cerut de user, 28 dec 2026):
// cu biblioteca pe un disc lipsă, o scanare Plex cu golire de coș o șterge toată.
// Fără importuri de server: îl citește și clientul.

import { DISK_MOUNTS, type SmartSummary, baseBlockDevice } from "./host-rates";

export const DISK_BLOCK_MESSAGE =
  "Serverul are o problemă cu un disc. Aplicația e blocată temporar. Te rog contactează-l pe Faicu.";

export interface MountEntry {
  source: string;
  mount: string;
  fstype: string;
  options: string[];
}

export function parseMounts(raw: string): MountEntry[] {
  return raw
    .split("\n")
    .map((line) => line.split(" "))
    .filter((p) => p.length >= 4)
    .map(([source, mount, fstype, options]) => ({
      source,
      mount,
      fstype,
      options: options.split(","),
    }));
}

// Montarea reală; linia `autofs` doar promite că montează la primul acces.
export function realMount(mounts: MountEntry[], mount: string): MountEntry | undefined {
  return mounts.filter((m) => m.mount === mount && m.fstype !== "autofs").at(-1);
}

// ext4 după o eroare: `ro`, iar pe kernelurile noi și `emergency_ro`/`shutdown`.
const BROKEN_OPTIONS = ["ro", "emergency_ro", "shutdown"];
// Bitul NVMe de temperatură: discul cald nu blochează aplicația.
const NVME_TEMPERATURE_BIT = 0x02;

function smartFailed(s: SmartSummary): boolean {
  if ((s.criticalWarning ?? 0) & ~NVME_TEMPERATURE_BIT) return true;
  // smartctl dă `passed: false` și numai pentru temperatură.
  return s.passed === false && s.criticalWarning !== NVME_TEMPERATURE_BIT;
}

export function diskProblems(input: {
  mounts: MountEntry[];
  // Există în /sys/class/block: un disc căzut poate rămâne listat ca montat.
  deviceExists: (name: string) => boolean;
  smart: Record<string, SmartSummary>;
}): string[] {
  const out: string[] = [];
  for (const { mount, label } of DISK_MOUNTS) {
    const entry = realMount(input.mounts, mount);
    if (!entry) {
      out.push(`${label}: nu e montat`);
      continue;
    }
    const device = entry.source.startsWith("/dev/") ? entry.source.split("/").at(-1)! : null;
    if (device && !input.deviceExists(device)) {
      out.push(`${label}: discul a dispărut din sistem`);
      continue;
    }
    if (entry.options.some((o) => BROKEN_OPTIONS.includes(o))) {
      out.push(`${label}: a trecut pe doar-citire`);
      continue;
    }
    const smart = device ? input.smart[baseBlockDevice(device)] : undefined;
    if (smart && smartFailed(smart)) out.push(`${label}: SMART raportează defect`);
  }
  return out;
}
