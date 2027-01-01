import { describe, it, expect } from "vitest";

import {
  bestOf,
  friendlyReleaseName,
  hdrVariantOf,
  sdrVariantOf,
  matchesForQuality,
  qualityRank,
  qualityDirection,
  pickFromSet,
  packOffer,
  tvStatusLabel,
  ONGOING_TV_STATUSES,
} from "./selection";
import type { FilelistTorrent } from "@/lib/filelist.functions";

// Doar câmpurile care contează pentru funcțiile testate — restul structurii
// de torrent Filelist e irelevantă aici.
function t(name: string, seeders: number, id = seeders): FilelistTorrent {
  return { id, name, seeders } as unknown as FilelistTorrent;
}

describe("bestOf", () => {
  it("ia primul din lista deja ordonată", () => {
    expect(bestOf([t("b", 10), t("a", 3)])?.name).toBe("b");
  });

  it("întoarce null pentru o listă goală", () => {
    expect(bestOf([])).toBeNull();
  });
});

describe("qualityRank", () => {
  it("ordonează calitățile cunoscute crescător", () => {
    expect(qualityRank("720p")).toBeLessThan(qualityRank("1080p"));
    expect(qualityRank("1080p")).toBeLessThan(qualityRank("4K"));
    expect(qualityRank("4K")).toBeLessThan(qualityRank("4K HDR"));
  });

  it("așază 1080p HDR între 1080p și 4K", () => {
    // Rezoluția primează, HDR departajează în interiorul ei: un 4K fără HDR
    // rămâne peste un 1080p HDR.
    expect(qualityRank("1080p")).toBeLessThan(qualityRank("1080p HDR"));
    expect(qualityRank("1080p HDR")).toBeLessThan(qualityRank("4K"));
  });

  it("dă 0 pentru necunoscut sau absent", () => {
    // Contează pentru upgrade-ul filmelor: un rang necunoscut nu trebuie să
    // pară niciodată „mai bun decât" ceva, ca să nu propunem o a doua
    // descărcare pe baza unei ghiceli.
    expect(qualityRank(null)).toBe(0);
    expect(qualityRank("480")).toBe(0);
    expect(qualityRank("SD")).toBe(0);
  });

  it("nu declară upgrade la calitate egală", () => {
    expect(qualityRank("1080p") > qualityRank("1080p")).toBe(false);
  });
});

describe("qualityDirection", () => {
  it("recunoaște urcarea în calitate", () => {
    expect(qualityDirection(["1080p"], "4K HDR")).toBe("upgrade");
    expect(qualityDirection(["720p"], "1080p")).toBe("upgrade");
  });

  it("recunoaște coborârea în calitate", () => {
    // Cazul pentru care există funcția: ai 4K HDR, dar vrei și un 1080p
    // (spațiu, un TV care nu duce 4K).
    expect(qualityDirection(["4K HDR"], "1080p")).toBe("downgrade");
    expect(qualityDirection(["4K"], "720p")).toBe("downgrade");
  });

  it("nu propune o calitate deja deținută", () => {
    // Nucleul problemei cu două versiuni: cu 4K HDR + 1080p în bibliotecă,
    // niciuna dintre ele nu mai are ce fi propusă, în niciun sens.
    expect(qualityDirection(["1080p"], "1080p")).toBeNull();
    expect(qualityDirection(["4K HDR", "1080p"], "4K HDR")).toBeNull();
    expect(qualityDirection(["4K HDR", "1080p"], "1080p")).toBeNull();
  });

  it("compară cu cea mai bună calitate deținută, nu cu prima", () => {
    // Cu 4K HDR și 720p în bibliotecă, un 1080p e o coborâre față de ce ai
    // mai bun — chiar dacă e peste 720p.
    expect(qualityDirection(["4K HDR", "720p"], "1080p")).toBe("downgrade");
    expect(qualityDirection(["720p", "1080p"], "4K")).toBe("upgrade");
  });

  it("nu propune nimic când nu există rang cunoscut de comparat", () => {
    expect(qualityDirection([], "1080p")).toBeNull();
    expect(qualityDirection(["480"], "1080p")).toBeNull();
    expect(qualityDirection(["1080p"], null)).toBeNull();
  });
});

describe("matchesForQuality", () => {
  const torrents = [
    t("Film.2024.1080p.BluRay.x264", 3),
    t("Film.2024.2160p.HDR.WEB-DL", 20),
    t("Film.2024.720p.WEB", 8),
    t("Film.2024.1080p.WEB-DL", 50),
  ];

  it("întoarce doar potrivirile de calitatea cerută, cele mai bune primele", () => {
    const res = matchesForQuality(torrents, "1080p", "movie");
    expect(res.map((x) => x.seeders)).toEqual([50, 3]);
  });

  it("nu amestecă 4K cu 1080p", () => {
    expect(
      matchesForQuality(torrents, "1080p", "movie").some((x) => x.name.includes("2160p")),
    ).toBe(false);
  });

  it("întoarce listă goală când nu există nimic la calitatea cerută", () => {
    expect(matchesForQuality([t("Film.2024.720p.WEB", 3)], "4K HDR", "movie")).toEqual([]);
  });
});

describe("pickFromSet", () => {
  it("scoate lista corespunzătoare fiecărei calități", () => {
    const set = {
      t720: [t("720", 1)],
      t1080: [t("1080", 2)],
      t1080Hdr: [t("1080hdr", 5)],
      t4k: [t("4k", 3)],
      t4kHdr: [t("hdr", 4)],
    };
    expect(pickFromSet(set, "720p")[0].name).toBe("720");
    expect(pickFromSet(set, "1080p")[0].name).toBe("1080");
    expect(pickFromSet(set, "1080p HDR")[0].name).toBe("1080hdr");
    expect(pickFromSet(set, "4K")[0].name).toBe("4k");
    expect(pickFromSet(set, "4K HDR")[0].name).toBe("hdr");
  });
});

describe("statusuri de serial", () => {
  it("recunoaște ca 'în curs' doar serialele care mai pot primi episoade", () => {
    // De asta depinde dacă ți se oferă butonul de urmărire: un serial
    // încheiat n-are ce aștepta.
    expect(ONGOING_TV_STATUSES.has("Returning Series")).toBe(true);
    expect(ONGOING_TV_STATUSES.has("In Production")).toBe(true);
    expect(ONGOING_TV_STATUSES.has("Ended")).toBe(false);
    expect(ONGOING_TV_STATUSES.has("Canceled")).toBe(false);
  });

  it("traduce statusurile cunoscute și lasă neatinse pe cele necunoscute", () => {
    expect(tvStatusLabel("Returning Series")).toBe("va reveni cu sezoane noi");
    expect(tvStatusLabel("Ceva Nou La TMDB")).toBe("Ceva Nou La TMDB");
  });
});

describe("perechile HDR / fără HDR", () => {
  it("merg în ambele sensuri doar la 1080p și 4K", () => {
    expect(hdrVariantOf("1080p")).toBe("1080p HDR");
    expect(hdrVariantOf("4K")).toBe("4K HDR");
    expect(hdrVariantOf("720p")).toBeNull();
    expect(hdrVariantOf("4K HDR")).toBeNull();
    expect(sdrVariantOf("1080p HDR")).toBe("1080p");
    expect(sdrVariantOf("4K HDR")).toBe("4K");
    expect(sdrVariantOf("1080p")).toBeNull();
  });
});

describe("numele afișat la confirmare", () => {
  it("film: titlu original fără punctuație, an, calitate", () => {
    expect(
      friendlyReleaseName({
        originalTitle: "Transformers: The Last Knight",
        year: "2017",
        quality: "1080p HDR",
        isSeasonPack: false,
      }),
    ).toBe("Transformers The Last Knight 2017 1080p HDR");
  });

  it("episod și sezon întreg", () => {
    const base = { originalTitle: "Severance", year: "2022", quality: "1080p" };
    expect(friendlyReleaseName({ ...base, season: 2, episode: 3, isSeasonPack: false })).toBe(
      "Severance 2022 S02E03 1080p",
    );
    expect(friendlyReleaseName({ ...base, season: 2, isSeasonPack: true })).toBe(
      "Severance 2022 Sezonul 2 1080p",
    );
  });

  it("titlul original în alt alfabet cade pe cel în română", () => {
    const base = { year: "2019", quality: "1080p", isSeasonPack: false, fallbackTitle: "Parazit" };
    expect(friendlyReleaseName({ ...base, originalTitle: "기생충" })).toBe("Parazit 2019 1080p");
    expect(friendlyReleaseName({ ...base, originalTitle: "Amélie" })).toBe("Amélie 2019 1080p");
  });
});

describe("packOffer", () => {
  const pack = (name: string) => ({ name }) as unknown as FilelistTorrent;
  const s03 = pack("Show.S03.1080p.WEB-DL");
  const multi = pack("Show.S01-S03.1080p.WEB-DL");

  it("sezon complet cu episoade separate: oferă înlocuirea, fără pachete multi-sezon", () => {
    expect(packOffer([multi, s03], true, 10)).toEqual({ torrents: [s03], replaces: true });
  });

  it("sezon complet fără ce înlocui (venit din pachet): fără buton", () => {
    expect(packOffer([s03], true, 0)).toBeNull();
    expect(packOffer([multi], true, 10)).toBeNull();
  });

  it("sezon incomplet: descărcare obișnuită", () => {
    expect(packOffer([multi, s03], false, 0)).toEqual({
      torrents: [multi, s03],
      replaces: false,
    });
    expect(packOffer([], false, 0)).toBeNull();
  });
});
