import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import iconv from "iconv-lite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// .srt din torrent în altă codare: originalul rămâne neatins (seed), copia
// UTF-8 ia numele pe care îl citește Plex.
let dir = "";
vi.mock("../qbit-client", () => ({
  qbitSetFilePriority: vi.fn(),
  qbitRenameFile: vi.fn(async (_u: string, _h: string, from: string, to: string) => {
    await rename(join(dir, from), join(dir, to));
  }),
}));

const { processMediaFile } = await import("./subtitle-pipeline");

const TEXT = "1\r\n00:00:01,000 --> 00:00:02,000\r\nŞi aşa că ţi-am spus: în fiecare zi.\r\n";
const original = iconv.encode(TEXT, "windows-1250");

const run = () =>
  processMediaFile({
    mediaFile: { index: 0, name: "Film.mkv", size: 1, progress: 1 },
    matchingSrtFiles: [{ index: 1, name: "Film.ro.srt", size: original.length, progress: 1 }],
    savePath: dir,
    qbitUrl: "",
    torrentHash: "h",
    qbitUser: "",
    qbitPass: "",
    searchTargetName: "Film",
    expectedEpisodeKey: null,
    getOsCandidates: async () => [],
    getSubsRoCandidates: async () => [],
  });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "subtitle-pipeline-"));
  await writeFile(join(dir, "Film.mkv"), "x");
  await writeFile(join(dir, "Film.ro.srt"), original);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("processMediaFile, .srt din torrent în Windows-1250", () => {
  it("păstrează originalul și scrie copia UTF-8", async () => {
    expect((await run()).outcome).toBe("reencoded_srt");
    expect(await readFile(join(dir, "Film.ro.srt.original"))).toEqual(original);
    expect(await readFile(join(dir, "Film.ro.srt"), "utf8")).toBe(TEXT);
  });
});
