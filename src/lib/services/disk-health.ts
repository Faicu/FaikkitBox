// Când un disc are probleme, aplicația se blochează (cerut de user, 28 dec 2026):
// cu biblioteca pe un disc lipsă, o scanare Plex cu golire de coș o șterge toată.
// Fără importuri de server: îl citește și clientul.

import { DISK_MOUNTS, type SmartSummary, baseBlockDevice } from "./host-rates";

export const DISK_BLOCK_MESSAGE =
  "Serverul are o problemă cu un disc. Aplicația e blocată temporar. Te rog contactează-l pe Faicu.";

// Numele stabil al discului: există cât îl vede sistemul, montat sau nu.
export const DISK_DEVICES: Record<string, string> = {
  "/media/ssd2tb": "/dev/disk/by-id/nvme-XPG_GAMMIX_S70_BLADE_2P2929A4H5HE",
  "/media/hddextern": "/dev/disk/by-id/wwn-0x50014ee211be11fd",
};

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

// Din mountinfo: `dev` (major:minor) spune de pe ce disc e de fapt un folder.
export function parseMountInfo(raw: string): Array<{ dev: string; mount: string; fstype: string }> {
  return raw
    .split("\n")
    .map((line) => line.split(" "))
    .filter((p) => p.includes("-"))
    .map((p) => ({ dev: p[2], mount: p[4], fstype: p[p.indexOf("-") + 1] }));
}

// Discurile montate aici pe care Plex le vede de pe alt device: containerul a
// pornit înaintea montării (sau discul a fost remontat) și are folderul vechi.
export function plexStaleDisks(hostInfo: string, plexInfo: string): DiskIssue[] {
  const real = (raw: string) => parseMountInfo(raw).filter((m) => m.fstype !== "autofs");
  const host = real(hostInfo);
  const plex = real(plexInfo);
  return DISK_MOUNTS.flatMap(({ mount, label }) => {
    const dev = host.filter((m) => m.mount === mount).at(-1)?.dev;
    if (mount === "/" || !dev) return [];
    const stale = plex.some(
      (m) => (m.mount === mount || m.mount.startsWith(`${mount}/`)) && m.dev !== dev,
    );
    return stale ? [{ mount, label, kind: "plex" as const }] : [];
  });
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

// `recovering`: montare în curs; `plex`: montat, dar containerele au rămas pe
// folderul gol.
export type DiskIssueKind = "missing" | "gone" | "readonly" | "smart" | "recovering" | "plex";

export interface DiskIssue {
  mount: string;
  label: string;
  kind: DiskIssueKind;
}

const KIND_TEXT: Record<DiskIssueKind, string> = {
  missing: "nu e montat",
  gone: "discul a dispărut din sistem",
  readonly: "a trecut pe doar-citire",
  smart: "SMART raportează defect",
  recovering: "montare în curs",
  plex: "montat, dar Plex trebuie repornit",
};

export const issueText = (i: DiskIssue) => `${i.label}: ${KIND_TEXT[i.kind]}`;

export function diskIssues(input: {
  mounts: MountEntry[];
  // Există în /sys/class/block: un disc căzut poate rămâne listat ca montat.
  deviceExists: (name: string) => boolean;
  smart: Record<string, SmartSummary>;
}): DiskIssue[] {
  const out: DiskIssue[] = [];
  for (const { mount, label } of DISK_MOUNTS) {
    const entry = realMount(input.mounts, mount);
    if (!entry) {
      out.push({ mount, label, kind: "missing" });
      continue;
    }
    const device = entry.source.startsWith("/dev/") ? entry.source.split("/").at(-1)! : null;
    if (device && !input.deviceExists(device)) {
      out.push({ mount, label, kind: "gone" });
      continue;
    }
    if (entry.options.some((o) => BROKEN_OPTIONS.includes(o))) {
      out.push({ mount, label, kind: "readonly" });
      continue;
    }
    const smart = device ? input.smart[baseBlockDevice(device)] : undefined;
    if (smart && smartFailed(smart)) out.push({ mount, label, kind: "smart" });
  }
  return out;
}
