import { describe, it, expect } from "vitest";
import { groupMovieVersions } from "./plex-browse-shared";
import { versionQuality } from "../media/torrent-quality";

describe("groupMovieVersions", () => {
  it("adună versiunile aceluiași TMDB, în ordinea primită", () => {
    const groups = groupMovieVersions([
      { id: 3, tmdb_id: 10 },
      { id: 2, tmdb_id: 20 },
      { id: 1, tmdb_id: 10 },
    ]);
    expect(groups.map((g) => g.map((r) => r.id))).toEqual([[3, 1], [2]]);
  });

  it("filmele fără TMDB rămân separate", () => {
    const rows = [
      { id: 1, tmdb_id: null },
      { id: 2, tmdb_id: null },
    ];
    expect(groupMovieVersions(rows)).toHaveLength(2);
  });
});

describe("versionQuality", () => {
  it("preferă calitatea din Plex, apoi numele lansării", () => {
    expect(versionQuality({ quality: "4K HDR", torrent_name: "X.1080p" })).toBe("4K HDR");
    expect(versionQuality({ quality: null, torrent_name: "X.2160p.WEB" })).toBe("4K");
  });
});
