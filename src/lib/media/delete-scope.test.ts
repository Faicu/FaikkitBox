import { describe, expect, it } from "vitest";

import { deleteScopeOf, deleteScopeTexts } from "./delete-scope";

const row = (season: number, episode: number | null, torrent_name: string) => ({
  season,
  episode,
  torrent_name,
});

describe("deleteScopeOf", () => {
  it("pachet desfăcut în episoade", () => {
    const scope = deleteScopeOf([1, 2, 3].map((e) => row(1, e, "Loki.S01.2160p")))!;
    expect(scope).toEqual({ kind: "pack", seasons: [1], episodes: 3 });
    const t = deleteScopeTexts(scope, "Loki");
    expect(t.button).toBe("sezonul 1 (3 episoade)");
    expect(t.name).toBe("Loki — Sezonul 1");
  });

  it("„de” de la 20 în sus", () => {
    const button = (episodes: number) =>
      deleteScopeTexts({ kind: "pack", seasons: [2], episodes }, "Show").button;
    expect(button(18)).toBe("sezonul 2 (18 episoade)");
    expect(button(28)).toBe("sezonul 2 (28 de episoade)");
  });

  it("pachet în desfacere: fără număr de episoade", () => {
    const rows = [row(1, null, "Loki.S01.2160p"), row(1, 1, "Loki.S01.2160p")];
    expect(deleteScopeOf(rows)).toEqual({ kind: "pack", seasons: [1], episodes: null });
  });

  it("pachet cu mai multe sezoane, încă nedesfăcut", () => {
    const scope = deleteScopeOf([row(1, null, "Show.S01-S03.1080p")])!;
    expect(scope).toEqual({ kind: "pack", seasons: [1, 2, 3], episodes: null });
    expect(deleteScopeTexts(scope, "Show").name).toBe("Show — Sezoanele 1–3");
  });

  it("episod cu torrent propriu", () => {
    const scope = deleteScopeOf([row(1, 4, "Loki.S01E04.1080p")])!;
    expect(scope).toEqual({ kind: "episodes", season: 1, episodes: [4] });
    const t = deleteScopeTexts(scope, "Loki");
    expect(t.button).toBe("episodul");
    expect(t.name).toBe("Loki — S01E04");
  });

  it("fișier cu două episoade", () => {
    const scope = deleteScopeOf([1, 2].map((e) => row(1, e, "Show.S01E01E02.1080p")))!;
    expect(deleteScopeTexts(scope, "Show").name).toBe("Show — S01E01–E02");
  });
});
