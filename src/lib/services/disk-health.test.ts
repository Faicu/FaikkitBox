import { describe, expect, it } from "vitest";
import { diskIssues, issueText, parseMounts, plexStaleDisks } from "./disk-health";
import type { SmartSummary } from "./host-rates";

const ROOT = "/dev/nvme1n1p2 / ext4 rw,relatime 0 0";
const SSD = "/dev/nvme0n1 /media/ssd2tb ext4 rw,noatime 0 0";
const AUTOFS = "systemd-1 /media/hddextern autofs rw,relatime 0 0";
const HDD = "/dev/sda1 /media/hddextern fuseblk rw,relatime 0 0";

const run = (
  lines: string[],
  smart: Record<string, Partial<SmartSummary>> = {},
  gone: string[] = [],
) =>
  diskIssues({
    mounts: parseMounts(lines.join("\n")),
    deviceExists: (n) => !gone.includes(n),
    smart: smart as Record<string, SmartSummary>,
  }).map(issueText);

describe("diskIssues", () => {
  it("totul montat, fără SMART = fără probleme", () => {
    expect(run([ROOT, SSD, AUTOFS, HDD])).toEqual([]);
  });
  it("SSD nemontat", () => {
    expect(run([ROOT, AUTOFS, HDD])).toEqual(["M.2 2TB: nu e montat"]);
  });
  it("doar autofs nu înseamnă montat", () => {
    expect(run([ROOT, SSD, AUTOFS])).toEqual(["HDD Extern: nu e montat"]);
  });
  it("doar-citire și disc dispărut", () => {
    const ro = SSD.replace("rw,", "ro,");
    expect(run([ROOT, ro, HDD])).toEqual(["M.2 2TB: a trecut pe doar-citire"]);
    expect(run([ROOT, SSD, HDD], {}, ["nvme0n1"])).toEqual([
      "M.2 2TB: discul a dispărut din sistem",
    ]);
  });
  it("SMART eșuat blochează, doar temperatura nu", () => {
    expect(run([ROOT, SSD, HDD], { sda: { passed: false } })).toEqual([
      "HDD Extern: SMART raportează defect",
    ]);
    expect(run([ROOT, SSD, HDD], { nvme0n1: { passed: false, criticalWarning: 2 } })).toEqual([]);
    expect(run([ROOT, SSD, HDD], { nvme0n1: { passed: false, criticalWarning: 6 } })).toHaveLength(
      1,
    );
  });
});

describe("plexStaleDisks", () => {
  const info = (dev: string, mount: string, fstype = "ext4") =>
    `1 2 ${dev} / ${mount} rw shared:1 - ${fstype} src rw`;
  const host = [
    info("0:45", "/media/hddextern", "autofs"),
    info("8:1", "/media/hddextern", "fuseblk"),
    info("259:0", "/media/ssd2tb"),
  ].join("\n");
  const hdd = info("8:1", "/media/hddextern/Filme", "fuseblk");
  const stale = (ssdDev: string) =>
    plexStaleDisks(host, [hdd, info(ssdDev, "/media/ssd2tb/Filme")].join("\n")).map(issueText);

  it("Plex pe același disc = în regulă", () => {
    expect(stale("259:0")).toEqual([]);
  });
  it("Plex rămas pe folderul gol de pe discul de sistem", () => {
    expect(stale("259:2")).toEqual(["M.2 2TB: montat, dar Plex trebuie repornit"]);
  });
});
