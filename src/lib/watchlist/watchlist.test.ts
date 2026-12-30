import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { airedEpisodeCount, matchLocalViews, watchState } from "./state";
import type { SyncSources } from "./sync";

process.env.FAIKKITBOX_DB_PATH = join(mkdtempSync(join(tmpdir(), "faikkitbox-test-")), "test.db");

let db: import("node:sqlite").DatabaseSync;
beforeAll(async () => {
  db = (await import("../db")).getDb();
  expect(db.location()).toBe(process.env.FAIKKITBOX_DB_PATH);
});

const movie = { id: "m1", title: "Film", type: "MOVIE", year: 2020 };
const show = { id: "s1", title: "Serial", type: "SHOW", year: 2021 };
const person = (uuid: string) => ({
  uuid,
  username: uuid,
  name: uuid.toUpperCase(),
  isOwner: false,
});

const sources = (over: Partial<SyncSources> = {}): SyncSources => ({
  people: async () => [person("a"), person("b")],
  watchlist: async (uuid) => (uuid === "a" ? [movie, show] : [movie]),
  history: async (uuid) =>
    uuid === "a"
      ? [
          {
            metadataItem: { id: "m1", type: "MOVIE", index: null, parent: null, grandparent: null },
          },
          {
            metadataItem: {
              id: "e1",
              type: "EPISODE",
              index: 1,
              parent: { index: 1 },
              grandparent: { id: "s1" },
            },
          },
        ]
      : [],
  addedDates: async () => [],
  details: async () => ({
    tmdbId: 7,
    imdbId: null,
    episodeCount: 2,
    title: null,
    originalTitle: null,
    secondaryTitle: null,
    posterPath: null,
  }),
  localViews: async () => [],
  ...over,
});

describe("wishlist", () => {
  it("un card per titlu, cu starea fiecăruia; o listă necitită rămâne", async () => {
    const { syncWatchlists } = await import("./sync");
    const { readWishlist } = await import("./read");
    await syncWatchlists(sources());
    const read = () =>
      Object.fromEntries(
        readWishlist().items.map((i) => [i.key, i.wanters.map((w) => `${w.name}:${w.state}`)]),
      );
    const expected = { m1: ["A:watched", "B:unseen"], s1: ["A:partial"] };
    expect(read()).toEqual(expected);

    const result = await syncWatchlists(
      sources({
        watchlist: async () => {
          throw new Error("timeout");
        },
        history: async () => {
          throw new Error("timeout");
        },
      }),
    );
    expect(result.error).toContain("liste necitite");
    expect(read()).toEqual(expected);
  });

  it("serial terminat doar când sunt văzute toate episoadele", () => {
    expect(watchState("tv", 2, 2)).toBe("watched");
    expect(watchState("tv", 2, null)).toBe("partial");
    expect(watchState("movie", 0, null)).toBe("unseen");
  });

  it("totalul serialului: doar episoadele apărute, fără speciale", () => {
    const seasons = [
      { season_number: 0, episode_count: 300 },
      { season_number: 1, episode_count: 10 },
      { season_number: 2, episode_count: 10 },
      { season_number: 3, episode_count: 8 },
    ];
    expect(airedEpisodeCount(seasons, { season_number: 2, episode_number: 4 })).toBe(14);
    expect(airedEpisodeCount(seasons, null)).toBeNull();
  });

  it("un remake cu același nume nu trece drept văzut", () => {
    const items = [{ itemId: "m", mediaType: "movie" as const, titles: ["Hercule"], year: 2014 }];
    const view = (year: number) => ({ type: "movie", title: "Hercule", year });
    expect(matchLocalViews([view(1997)], items, new Map())).toEqual([]);
    expect(matchLocalViews([view(2014)], items, new Map())).toHaveLength(1);
  });

  it("istoricul serverului: după ID, iar pentru titlurile șterse după nume", () => {
    const items = [{ itemId: "s1", mediaType: "tv" as const, titles: ["Cămătarii"] }];
    expect(
      matchLocalViews(
        [
          { type: "episode", title: "x", show: "Altceva", season: 1, episode: 1, ratingKey: "5" },
          { type: "episode", title: "y", show: "Camatarii", season: 1, episode: 2 },
          { type: "episode", title: "z", show: "Camatarii", season: 0, episode: 1 },
          { type: "movie", title: "Camatarii" },
        ],
        items,
        new Map([["5", "s1"]]),
      ),
    ).toEqual([
      { itemId: "s1", ep: "1x1" },
      { itemId: "s1", ep: "1x2" },
    ]);
  });
});
