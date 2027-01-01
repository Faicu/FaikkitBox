import { describe, expect, it } from "vitest";

import {
  isBetterSync,
  audioShift,
  isConfidentSync,
  isWellSynced,
  isWorthReplacing,
  measureSync,
  parseSrtTiming,
  dialogueOnly,
  retimeLabel,
  retimeSrt,
  pickReferenceStream,
  speechCorrelation,
} from "./subtitle-verify";

const srt = (starts: number[]) =>
  starts
    .map((s, i) => {
      const t = (x: number) =>
        `00:${String(Math.floor(x / 60)).padStart(2, "0")}:${String(Math.floor(x % 60)).padStart(2, "0")},${String(Math.round((x % 1) * 1000)).padStart(3, "0")}`;
      return `${i + 1}\n${t(s)} --> ${t(s + 1.5)}\nreplică\n`;
    })
    .join("\n");

// Replici la intervale neregulate, ca într-un episod real.
function episode(seed: number, n = 300): number[] {
  let x = 5;
  let r = seed;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    r = (r * 1103515245 + 12345) % 2147483648;
    x += 1.5 + (r / 2147483648) * 8;
    out.push(Math.round(x * 1000) / 1000);
  }
  return out;
}

describe("parseSrtTiming", () => {
  it("citește începuturile și sfârșitul ultimei replici", () => {
    const t = parseSrtTiming(srt([6.093, 7.79, 61.5]));
    expect(t.starts).toEqual([6.093, 7.79, 61.5]);
    expect(t.lastEnd).toBeCloseTo(63);
  });
});

// Intervalele de vorbire ale unui episod, din începuturile de mai sus.
const speech = (starts: number[]) => starts.map((s): [number, number] => [s, s + 1.2]);

describe("measureSync", () => {
  // ~1 h 50 min de dialog, cât un film.
  const film = speech(episode(3, 1200));
  const shifted = (ivs: Array<[number, number]>, f: (t: number) => number) =>
    ivs.map(([a, b]): [number, number] => [f(a), f(b)]);

  it("sincronizată: fără corecție", () => {
    const m = measureSync(film, film);
    expect(m.retime).toBeUndefined();
    expect(m.score).toBeGreaterThan(0.95);
  });

  it("alunecare 24 față de 23,976 fps (The Dog Stars): corectează viteza", () => {
    const m = measureSync(
      shifted(film, (t) => t * 1.001 + 0.4),
      film,
    );
    expect(m.retime?.ratio).toBeCloseTo(1000 / 1001, 6);
    expect(m.offset).toBe(0);
    expect(m.score).toBeGreaterThan(0.8);
  });

  it("alunecare cu câștig sub 0,1 (The Rookie S08E01): o corectează dacă ține peste tot", () => {
    // Traducere cu timpi mult diferiți de referință: scor mic, câștig mic.
    const long = episode(7, 500).map((s): [number, number] => [s, s + 2.5]);
    let q = 7;
    const drifting = long.map(([a, b]): [number, number] => {
      q = (q * 48271) % 2147483647;
      const j = (q / 2147483647 - 0.5) * 4;
      return [a * 1.001 + 0.4 + j, b * 1.001 + 0.4 + j];
    });
    const gain =
      speechCorrelation(
        drifting.map(([a, b]): [number, number] => [(a * 1000) / 1001, (b * 1000) / 1001]),
        long,
      ).score - speechCorrelation(drifting, long).score;
    expect(gain).toBeLessThan(0.1);
    expect(measureSync(drifting, long).retime?.ratio).toBeCloseTo(1000 / 1001, 6);
  });

  it("decalaj constant: deplasează", () => {
    const m = measureSync(
      shifted(film, (t) => t + 3.5),
      film,
    );
    expect(m.retime?.ratio).toBe(1);
    expect(m.retime?.shift).toBeCloseTo(-3.5, 0);
    expect(m.offset).toBe(0);
  });

  it("o scenă în plus la mijloc (The Shield S01E13): corectează pe bucăți", () => {
    const half = film[Math.floor(film.length / 2)][0];
    const m = measureSync(
      shifted(film, (t) => (t < half ? t + 3 : t + 9)),
      film,
    );
    expect(m.retime?.shift).toBeCloseTo(-3, 0);
    expect(m.retime?.cuts).toHaveLength(1);
    expect(m.retime?.cuts?.[0].shift).toBeCloseTo(-9, 0);
    // Tăietura cade lângă locul real (în timpul subtitrării, +3 s).
    expect(Math.abs(m.retime!.cuts![0].at - (half + 3))).toBeLessThan(15);
    expect(m.offset).toBe(0);
    expect(m.score).toBeGreaterThan(0.9);
  });

  it("decalaj schimbat peste tot (alt montaj): nu corectează", () => {
    const step = film[film.length - 1][0] / 6;
    const m = measureSync(
      shifted(film, (t) => t + 4 * Math.floor(t / step)),
      film,
    );
    expect(m.retime).toBeUndefined();
    expect(m.unsteady).toBe(true);
    expect(isWellSynced(m)).toBe(false);
  });

  it("decalaj de peste un minut (Amazon cu intro, The Shield): îl găsește", () => {
    const m = measureSync(
      shifted(film, (t) => t + 75),
      film,
    );
    expect(m.retime?.shift).toBeCloseTo(-75, 0);
  });
});

describe("audioShift", () => {
  const film = speech(episode(5, 600));
  const shifted = (ivs: Array<[number, number]>, d: number) =>
    ivs.map(([a, b]): [number, number] => [a + d, b + d]);

  it("decalaj mare: îl găsește, la ~0,1 s", () => {
    const r = audioShift(shifted(film, 60), film);
    expect(r?.shift).toBeCloseTo(-60, 0);
  });

  it("decalaj mic (sub 5 s): nu atinge nimic — audio nu e destul de precis", () => {
    expect(audioShift(shifted(film, 2), film)).toBeNull();
  });
});

describe("retimeLabel", () => {
  it("fără „,0” la secundele întregi", () => {
    expect(retimeLabel({ ratio: 1, shift: -85, cuts: [{ at: 1480, shift: -93 }] })).toBe(
      "pe bucăți: −85 s / −93 s",
    );
    expect(retimeLabel({ ratio: 1, shift: -1.5 })).toBe("−1,5 s");
  });
});

describe("retimeSrt", () => {
  it("aplică viteza și deplasarea, restul textului rămâne", () => {
    const out = retimeSrt("1\n01:00:00,000 --> 01:00:02,500\nSalut\n", {
      ratio: 1000 / 1001,
      shift: -1,
    });
    expect(out).toBe("1\n00:59:55,404 --> 00:59:57,901\nSalut\n");
  });

  it("pe bucăți: o replică peste tăietură se mută întreagă", () => {
    const out = retimeSrt("00:10:00,000 --> 00:10:04,000\n\n00:20:00,000 --> 00:20:01,000", {
      ratio: 1,
      shift: -1,
      cuts: [{ at: 601, shift: -10 }],
    });
    expect(out).toBe("00:09:59,000 --> 00:10:03,000\n\n00:19:50,000 --> 00:19:51,000");
  });

  it("nu coboară sub zero", () => {
    expect(retimeSrt("00:00:00,500 --> 00:00:01,000", { ratio: 1, shift: -2 })).toBe(
      "00:00:00,000 --> 00:00:00,000",
    );
  });
});

describe("speechCorrelation", () => {
  const e1 = speech(episode(1));
  const e2 = speech(episode(2));

  it("același episod: corelație maximă", () => {
    expect(speechCorrelation(e1, e1).score).toBeGreaterThan(0.95);
  });

  it("același episod cu decalaj constant (alt release): tot se potrivește", () => {
    const m = speechCorrelation(
      e1.map(([a, b]): [number, number] => [a + 3.5, b + 3.5]),
      e1,
    );
    expect(m.score).toBeGreaterThan(0.9);
    expect(m.offset).toBeCloseTo(-3.5, 0);
  });

  it("același episod, replici împărțite altfel (The Rookie S08): tot se potrivește", () => {
    // Traducătorul unește câte două replici consecutive într-una.
    const merged: Array<[number, number]> = [];
    for (let i = 0; i + 1 < e1.length; i += 2) merged.push([e1[i][0], e1[i + 1][1]]);
    expect(speechCorrelation(merged, e1).score).toBeGreaterThan(0.45);
  });

  it("alt episod: sub prag (MobLand S02E02 cu subtitrarea lui E01)", () => {
    expect(speechCorrelation(e2, e1).score).toBeLessThan(0.45);
  });
});

describe("isBetterSync", () => {
  it("la scor practic egal câștigă decalajul mai mic (Euphoria S01E02)", () => {
    const kings = { score: 0.467, offset: 0 };
    const afg = { score: 0.468, offset: 8 };
    expect(isBetterSync(afg, kings)).toBe(false);
    expect(isBetterSync(kings, afg)).toBe(true);
  });

  it("la scor și decalaj egale rămâne cea deja aleasă", () => {
    expect(isBetterSync({ score: 0.5, offset: 0 }, { score: 0.5, offset: 0 })).toBe(false);
  });

  it("altfel decide scorul, oricare ar fi decalajul", () => {
    expect(isBetterSync({ score: 0.9, offset: 3 }, { score: 0.6, offset: 0 })).toBe(true);
    expect(isBetterSync({ score: 0.6, offset: 0 }, { score: 0.9, offset: 3 })).toBe(false);
  });

  it("prima variantă măsurată e mereu mai bună decât nimic", () => {
    expect(isBetterSync({ score: 0.46, offset: 20 }, null)).toBe(true);
  });
});

describe("isConfidentSync", () => {
  const exact = { matchedCriteria: 5, maxCriteria: 5 };
  const other = { matchedCriteria: 3, maxCriteria: 5 };

  it("bine sincronizată e sigură oricare ar fi numele", () => {
    expect(isConfidentSync({ score: 0.91, offset: 0 }, other)).toBe(true);
  });

  it("release identic, fără decalaj: sigură și sub pragul de corelație (Euphoria S01)", () => {
    expect(isConfidentSync({ score: 0.47, offset: 0 }, exact)).toBe(true);
    expect(isConfidentSync({ score: 0.54, offset: -0.5 }, exact)).toBe(true);
  });

  it("decalaj variabil: nesigură chiar cu release identic și scor mare", () => {
    expect(isWellSynced({ score: 0.9, offset: 0, unsteady: true })).toBe(false);
    expect(isConfidentSync({ score: 0.9, offset: 0, unsteady: true }, exact)).toBe(false);
  });

  it("sub prag rămâne aproximativă cu alt release sau cu decalaj", () => {
    expect(isConfidentSync({ score: 0.47, offset: 0 }, other)).toBe(false);
    expect(isConfidentSync({ score: 0.47, offset: 8 }, exact)).toBe(false);
    expect(isConfidentSync({ score: 0.9, offset: 2 }, exact)).toBe(false);
  });
});

describe("isWorthReplacing", () => {
  const match = { matchedCriteria: 3, maxCriteria: 5 };
  const current = { score: 0.85, offset: 2 };

  it("variantă curată cu scor mai mic decât cea decalată: o înlocuiește", () => {
    expect(isWorthReplacing({ score: 0.8, offset: 0 }, match, current)).toBe(true);
  });

  it("corecție pe bucăți cu scor mai mic: nu", () => {
    const pieces = { ratio: 1, shift: -0.5, cuts: [{ at: 1000, shift: 3 }] };
    expect(isWorthReplacing({ score: 0.8, offset: 0, retime: pieces }, match, current)).toBe(false);
    expect(isWorthReplacing({ score: 0.9, offset: 0, retime: pieces }, match, current)).toBe(true);
  });

  it("cu decalaj rămas: nu", () => {
    expect(isWorthReplacing({ score: 0.9, offset: 2 }, match, current)).toBe(false);
  });
});

describe("pickReferenceStream", () => {
  const stream = (
    index: number,
    language: string,
    extra: { title?: string; forced?: number; hi?: number; codec?: string } = {},
  ) => ({
    index,
    codec_name: extra.codec ?? "subrip",
    disposition: { forced: extra.forced ?? 0, hearing_impaired: extra.hi ?? 0 },
    tags: { language, title: extra.title },
  });

  it("sare peste pista forțată și preferă engleza completă înaintea SDH (The Fix)", () => {
    const picked = pickReferenceStream([
      stream(2, "eng", { title: "English [Forced]", forced: 1 }),
      stream(3, "eng", { title: "English" }),
      stream(4, "eng", { title: "English [SDH]", hi: 1 }),
    ]);
    expect(picked?.index).toBe(3);
  });

  it("recunoaște pista forțată și doar după titlu", () => {
    expect(
      pickReferenceStream([stream(2, "eng", { title: "Forced" }), stream(3, "eng")])?.index,
    ).toBe(3);
  });

  it("folosește SDH când e singura completă", () => {
    expect(
      pickReferenceStream([
        stream(2, "eng", { forced: 1 }),
        stream(3, "eng", { title: "English SDH" }),
      ])?.index,
    ).toBe(3);
  });

  it("fără reper când rămân doar piste forțate, române sau grafice", () => {
    expect(
      pickReferenceStream([
        stream(2, "eng", { forced: 1 }),
        stream(3, "rum"),
        stream(4, "eng", { codec: "hdmv_pgs_subtitle" }),
      ]),
    ).toBeNull();
  });
});

describe("dialogueOnly", () => {
  it("scoate efectele sonore și muzica, păstrează dialogul", () => {
    const srt = [
      "1\n00:00:05,000 --> 00:00:08,000\n[ BIRDS CHIRPING ]",
      "2\n00:00:09,000 --> 00:00:10,000\n**",
      "3\n00:00:11,000 --> 00:00:12,000\n-HEY, FRED.\n-HEY.",
    ].join("\n\n");
    const t = parseSrtTiming(dialogueOnly(srt));
    expect(t.starts).toEqual([11]);
  });
});
