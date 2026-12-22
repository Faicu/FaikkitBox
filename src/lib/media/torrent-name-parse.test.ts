import { describe, it, expect } from "vitest";
import { coveredByRow, parseSeasonEpisodeFromName } from "./torrent-name-parse";

// De aici pornește forma rândului din `media`: `episode: null` îl face pachet
// de sezon (desfăcut apoi de resolveSeasonPackPlexLinks), un număr îl face
// episod legat direct. O citire greșită nu se mai corectează mai târziu —
// rândul rămâne cu forma greșită până la ștergere.
describe("parseSeasonEpisodeFromName", () => {
  it("citește un episod", () => {
    expect(parseSeasonEpisodeFromName("Severance.S02E05.1080p.WEB-DL.DDP5.1.H.264-NTb")).toEqual({
      season: 2,
      episode: 5,
    });
  });

  it("citește un pachet de sezon ca episode null", () => {
    expect(parseSeasonEpisodeFromName("Severance.S02.1080p.ATVP.WEB-DL.DDP5.1-FLUX")).toEqual({
      season: 2,
      episode: null,
    });
  });

  it("nu depinde de majuscule", () => {
    expect(parseSeasonEpisodeFromName("show.s01e03.720p")).toEqual({ season: 1, episode: 3 });
    expect(parseSeasonEpisodeFromName("show.s01.720p")).toEqual({ season: 1, episode: null });
  });

  it("întoarce null pentru un film", () => {
    expect(parseSeasonEpisodeFromName("Dune.Part.Two.2024.2160p.UHD.BluRay.x265-GROUP")).toBeNull();
  });

  it("nu ia un număr mai lung drept sezon", () => {
    // `(?!\d)` din regex: „S012" nu e sezonul 1.
    expect(parseSeasonEpisodeFromName("Title.S012.1080p")).toBeNull();
  });

  it("găsește marcajul și când nu e delimitat de puncte", () => {
    expect(parseSeasonEpisodeFromName("Show S03E10 1080p")).toEqual({ season: 3, episode: 10 });
  });

  it("citește toate episoadele unui fișier multiplu", () => {
    for (const name of ["Show.S01E01E02.1080p", "Show.S01E01-E02.1080p"]) {
      expect(parseSeasonEpisodeFromName(name)).toEqual({ season: 1, episode: 1, episodeEnd: 2 });
    }
  });

  it("citește toate sezoanele unui pachet multiplu", () => {
    for (const name of ["Show.S01-S03.1080p", "Show.S01-03.1080p"]) {
      expect(parseSeasonEpisodeFromName(name)).toEqual({ season: 1, episode: null, seasonEnd: 3 });
    }
  });

  it("nu ia adâncimea de culoare sau rezoluția drept interval", () => {
    expect(parseSeasonEpisodeFromName("Show.S01-10bit.1080p")).toEqual({
      season: 1,
      episode: null,
    });
    expect(parseSeasonEpisodeFromName("Show.S01E01-10bit")).toEqual({ season: 1, episode: 1 });
    expect(parseSeasonEpisodeFromName("Show.S01E01-720p")).toEqual({ season: 1, episode: 1 });
  });
});

describe("coveredByRow", () => {
  it("un rând de pachet acoperă toate sezoanele din nume", () => {
    expect(coveredByRow({ season: 2, episode: null, torrentName: "Show.S01-S03.1080p" })).toEqual(
      [1, 2, 3].map((season) => ({ season, episode: null })),
    );
  });

  it("un rând de episod multiplu acoperă ambele episoade", () => {
    expect(coveredByRow({ season: 1, episode: 1, torrentName: "Show.S01E01E02" })).toEqual([
      { season: 1, episode: 1 },
      { season: 1, episode: 2 },
    ]);
  });

  it("un episod desfăcut dintr-un pachet rămâne doar al lui", () => {
    expect(coveredByRow({ season: 2, episode: 4, torrentName: "Show.S01-S03" })).toEqual([
      { season: 2, episode: 4 },
    ]);
  });
});
