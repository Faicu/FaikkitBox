import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Traducerea provizorie: căutată fără termen, înlocuită doar cu alta diferită.
// Calea bazei se setează ÎNAINTE de orice import al lui db.ts.
const dir = mkdtempSync(join(tmpdir(), "faikkitbox-test-"));
const dbFile = join(dir, "test.db");
process.env.FAIKKITBOX_DB_PATH = dbFile;

let db: ReturnType<typeof import("../db").getDb>;
let retry: typeof import("./subtitle-retry");
let media: typeof import("../media/media");
let pipeline: typeof import("./subtitle-pipeline");
let checks: typeof import("./subtitle-checks");

beforeAll(async () => {
  db = (await import("../db")).getDb();
  if (db.location() !== dbFile) throw new Error(`Altă bază decât cea temporară: ${db.location()}`);
  retry = await import("./subtitle-retry");
  media = await import("../media/media");
  pipeline = await import("./subtitle-pipeline");
  checks = await import("./subtitle-checks");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => db.exec("DELETE FROM media"));

const srt = (lines: string[]) =>
  lines.map((l, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${l}\n`).join("\n");
const mine = srt([
  "Și nu știu ce să fac.",
  "Vino aici, te rog.",
  "Este foarte târziu.",
  "Nu mai pot să aștept.",
  "Mâine plecăm în oraș.",
]);
const human = srt([
  "Habar n-am ce să fac.",
  "Hai încoace, te rog.",
  "E tare târziu și plouă.",
  "Nu mai am răbdare deloc.",
  "Mâine mergem în oraș și gata.",
]);

describe("isSameTranslation", () => {
  it("aceeași, cu alți timpi și o replică corectată: da", () => {
    const edited = mine.replace("te rog.", "vă rog.").replace(/00:00:0/g, "00:01:0");
    expect(checks.isSameTranslation(edited, mine)).toBe(true);
  });
  it("altă traducere: nu", () => {
    expect(checks.isSameTranslation(human, mine)).toBe(false);
  });
});

function add(completedDaysAgo: number) {
  db.prepare(
    `INSERT INTO media (media_type, title, torrent_name, torrent_hash, completed_at,
                        has_romanian_subtitle, subtitle_checked_at, subtitle_provisional)
     VALUES ('movie', 'Film', 'Film.2026.1080p.WEB-DL', 'h', datetime('now', ?), 1,
             datetime('now', '-30 hours'), 1)`,
  ).run(`-${completedDaysAgo} days`);
}
const flags = () =>
  db
    .prepare(
      "SELECT subtitle_provisional AS p, subtitle_approximate AS a, has_romanian_subtitle AS ro FROM media",
    )
    .get();

describe("marcajul „provizorie” în bază", () => {
  it("se caută și după cele 14 zile", () => {
    add(60);
    expect(retry.listTorrentsDueForSubtitleRetry()).toMatchObject([
      { torrent_hash: "h", provisional: 1 },
    ]);
  });
  it("rămâne cât nu apare alta, fără să devină „aproximativă”", () => {
    add(1);
    for (const outcome of ["provisional_kept", "srt_already_ok", "retimed_srt", "download_failed"])
      media.updateMediaSubtitleStatus("h", { outcome, detail: "" } as never);
    expect(flags()).toMatchObject({ p: 1 });
    media.updateMediaSubtitleStatus("h", { outcome: "provisional_kept", detail: "" } as never);
    expect(flags()).toMatchObject({ p: 1, a: 0, ro: 1 });
  });
  it("cade la o subtitrare descărcată", () => {
    add(1);
    media.updateMediaSubtitleStatus("h", { outcome: "downloaded", detail: "" } as never);
    expect(flags()).toMatchObject({ p: 0, ro: 1 });
  });
});

describe("processMediaFile cu traducere provizorie", () => {
  const video = "Film.2026.1080p.WEB-DL.mkv";
  const sidecar = join(dir, "Film.2026.1080p.WEB-DL.ro.srt");
  const run = (content: string | null) => {
    writeFileSync(join(dir, video), "x");
    writeFileSync(sidecar, mine);
    rmSync(`${sidecar}.provizoriu`, { force: true });
    return pipeline.processMediaFile({
      mediaFile: { name: video, size: 1, progress: 1 } as never,
      matchingSrtFiles: [],
      savePath: dir,
      qbitUrl: "http://qbit.test",
      torrentHash: "h",
      qbitUser: "u",
      qbitPass: "p",
      searchTargetName: "Film.2026.1080p.WEB-DL",
      expectedEpisodeKey: null,
      provisional: true,
      getOsCandidates: async () => [],
      getSubsRoCandidates: async () =>
        content == null
          ? []
          : [
              {
                release: "Film.2026.1080p.WEB-DL",
                fileName: "f.srt",
                content: Buffer.from(content),
              },
            ],
    });
  };

  it("fără variante: rămâne", async () => {
    expect((await run(null)).outcome).toBe("provisional_kept");
    expect(readFileSync(sidecar, "utf-8")).toBe(mine);
  });
  it("propria traducere găsită online: rămâne", async () => {
    expect((await run(mine)).outcome).toBe("provisional_kept");
    expect(existsSync(`${sidecar}.provizoriu`)).toBe(false);
  });
  it("altă traducere: o înlocuiește și păstrează rezerva", async () => {
    expect((await run(human)).outcome).toBe("downloaded");
    expect(readFileSync(sidecar, "utf-8")).toBe(human);
    expect(readFileSync(`${sidecar}.provizoriu`, "utf-8")).toBe(mine);
  });
});
