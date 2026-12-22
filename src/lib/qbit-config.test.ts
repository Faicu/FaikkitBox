import { describe, it, expect, afterEach, vi } from "vitest";
import { qbitConfiguredCreds, qbitEnv } from "./qbit-config";

afterEach(() => vi.unstubAllEnvs());

describe("configurația qBittorrent", () => {
  it("fără QBIT_URL: qbitEnv folosește rezerva, qbitConfiguredCreds întoarce null", () => {
    vi.stubEnv("QBIT_URL", undefined);
    vi.stubEnv("QBIT_USERNAME", "u");
    vi.stubEnv("QBIT_PASSWORD", "p");
    expect(qbitEnv().url).toBe("http://192.168.1.192:25556");
    expect(qbitConfiguredCreds()).toBeNull();
  });

  it("taie slash-ul final din adresa configurată", () => {
    vi.stubEnv("QBIT_URL", "http://qbit.test/");
    vi.stubEnv("QBIT_USERNAME", "u");
    vi.stubEnv("QBIT_PASSWORD", "p");
    expect(qbitConfiguredCreds()).toEqual({ url: "http://qbit.test", user: "u", pass: "p" });
  });
});
