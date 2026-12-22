import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "faikkitbox-admin-test-"));
process.env.FAIKKITBOX_DB_PATH = join(dir, "test.db");

type DbModule = typeof import("./db");
let ensureFirstAdmin: DbModule["ensureFirstAdmin"];
let db: ReturnType<DbModule["getDb"]>;

const users = () =>
  db
    .prepare("SELECT username, role, status FROM users")
    .all()
    .map((r) => ({ ...r }));

beforeAll(async () => {
  const mod = await import("./db");
  ensureFirstAdmin = mod.ensureFirstAdmin;
  db = mod.getDb();
});

beforeEach(() => {
  db.exec("DELETE FROM users");
  vi.stubEnv("ADMIN_USER", "sef");
  vi.stubEnv("ADMIN_PASS", "parola-lunga-de-test");
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("ensureFirstAdmin", () => {
  it("creează adminul pe o bază fără conturi", () => {
    ensureFirstAdmin(db);
    expect(users()).toEqual([{ username: "sef", role: "admin", status: "approved" }]);
  });

  it("nu adaugă nimic când există deja un cont", () => {
    db.prepare("INSERT INTO users (username, password_hash) VALUES ('ana', 'x:y')").run();
    ensureFirstAdmin(db);
    expect(users().map((u) => u.username)).toEqual(["ana"]);
  });

  it.each(["", "scurta", "schimba-asta-cu-o-parola-puternica"])("refuză parola „%s”", (pass) => {
    vi.stubEnv("ADMIN_PASS", pass);
    ensureFirstAdmin(db);
    expect(users()).toEqual([]);
  });
});
