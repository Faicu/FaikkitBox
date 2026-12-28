import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./disk-health.server", () => ({
  disksBroken: async () => true,
  assertDisksOk: async () => {
    throw new Error("disc");
  },
}));

afterEach(() => vi.unstubAllGlobals());

describe("cu un disc defect", () => {
  it("Plex nu se scanează și coșul nu se golește", async () => {
    vi.stubEnv("PLEX_TOKEN", "t");
    const fetchMock = vi.fn(async (_url: string) =>
      Response.json({ MediaContainer: { Directory: [{ type: "movie", key: "1" }] } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { refreshPlexLibraryAndEmptyTrash } = await import("../plex-refresh");
    await refreshPlexLibraryAndEmptyTrash("movie");
    const urls = fetchMock.mock.calls.map((c) => c[0]);
    expect(urls.filter((u) => /refresh|emptyTrash/.test(u))).toEqual([]);
  });

  it("ștergerea se oprește înainte de qBittorrent", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { deleteTorrentNow } = await import("../filelist/delete-title");
    await expect(
      deleteTorrentNow({ torrent_hash: "abc", media_type: "movie", imdb_id: null }),
    ).rejects.toThrow("disc");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
