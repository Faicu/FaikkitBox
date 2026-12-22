import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bucketTemps, tempPeaks } from "./temp-history";

// Calea bazei se setează ÎNAINTE de orice import al lui db.ts.
const dir = mkdtempSync(join(tmpdir(), "faikkitbox-temp-test-"));
process.env.FAIKKITBOX_DB_PATH = join(dir, "test.db");

let store: typeof import("./temp-history.server");

beforeAll(async () => {
  store = await import("./temp-history.server");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const MIN = 60_000;

describe("temperaturi salvate", () => {
  it("păstrează maximul pe minut și șterge ce e mai vechi de 30 de zile", () => {
    const now = 1_000_000 * MIN;
    const old = now - 31 * 24 * 60 * MIN;
    store.recordTempSample({ ts: old, cpu: 90 });
    store.recordTempSample({ ts: now - 2 * MIN, cpu: 50, load: 10 });
    store.recordTempSample({ ts: now - 2 * MIN + 5000, cpu: 85, load: 70 });
    store.recordTempSample({ ts: now - 2 * MIN + 10_000, cpu: 52 });
    // Abia eșantionul din minutul următor îl scrie pe cel dinainte.
    store.recordTempSample({ ts: now - MIN, cpu: 49 });
    store.recordTempSample({ ts: now, cpu: 49 });

    const h = store.readTempHistory("30z", now);
    expect(h.since).toBe(now - 2 * MIN);
    expect(h.peaks).toEqual([{ start: now - 2 * MIN, end: now - 2 * MIN, max: 85, load: 70 }]);
    expect(Math.max(...h.points.flatMap((p) => p.cpu ?? []))).toBe(85);
  });
});

describe("tempPeaks", () => {
  it("unește minutele apropiate și desparte vârfurile separate", () => {
    const at = (m: number, cpu: number) => ({ ts: m * MIN, cpu });
    const peaks = tempPeaks([at(1, 81), at(2, 70), at(3, 86), at(4, 60), at(30, 82)]);
    expect(peaks.map((p) => [p.start / MIN, p.end / MIN, p.max])).toEqual([
      [1, 3, 86],
      [30, 30, 82],
    ]);
  });
});

describe("bucketTemps", () => {
  it("lasă gol intervalul fără date", () => {
    const out = bucketTemps([{ ts: 0, cpu: 50 }], 0, 20 * MIN, 10 * MIN);
    expect(out).toEqual([{ ts: 0, cpu: 50 }, { ts: 10 * MIN }, { ts: 20 * MIN }]);
  });
});
