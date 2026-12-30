import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Calea bazei se setează ÎNAINTE de orice import al lui db.ts.
const dir = mkdtempSync(join(tmpdir(), "faikkitbox-test-"));
const dbFile = join(dir, "test.db");
process.env.FAIKKITBOX_DB_PATH = dbFile;

let history: typeof import("./qbit-upload-history.server");
let db: ReturnType<typeof import("../db").getDb>;

beforeAll(async () => {
  db = (await import("../db")).getDb();
  if (db.location() !== dbFile) {
    throw new Error(`Testul a deschis altă bază decât cea temporară: ${db.location()}`);
  }
  history = await import("./qbit-upload-history.server");
});

beforeEach(() => {
  db.exec("DELETE FROM qbit_upload_samples");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 30, 12);

describe("upload în ultimele 24h", () => {
  it("fără eșantioane: null", () => {
    expect(history.uploadInLastDay(500, NOW)).toBeNull();
  });

  it("cu istoric scurt, numără de la primul eșantion", () => {
    history.recordUploadSample(100, NOW - 2 * HOUR);
    expect(history.uploadInLastDay(500, NOW)).toEqual({ bytes: 400, since: NOW - 2 * HOUR });
  });

  it("numără de acum 24h, nu de mai demult", () => {
    history.recordUploadSample(100, NOW - 24.5 * HOUR);
    history.recordUploadSample(200, NOW - 24 * HOUR);
    history.recordUploadSample(300, NOW - HOUR);
    expect(history.uploadInLastDay(500, NOW)).toEqual({ bytes: 300, since: NOW - 24 * HOUR });
  });

  it("șterge eșantioanele mai vechi de 25h", () => {
    history.recordUploadSample(100, NOW - 26 * HOUR);
    history.recordUploadSample(200, NOW);
    expect(db.prepare("SELECT COUNT(*) n FROM qbit_upload_samples").get()).toEqual({ n: 1 });
  });

  it("după un total scăzut, renunță doar la eșantioanele de peste el", () => {
    history.recordUploadSample(100, NOW - 3 * HOUR);
    history.recordUploadSample(900, NOW - 2 * HOUR);
    history.recordUploadSample(150, NOW - HOUR);
    expect(history.uploadInLastDay(150, NOW)).toEqual({ bytes: 50, since: NOW - 3 * HOUR });
  });
});
