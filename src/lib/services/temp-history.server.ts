// Temperaturile salvate în SQLite: un rând pe minut cu maximele eșantioanelor
// de la 5 s (host-history.server.ts), păstrate 30 de zile (~43.000 de rânduri).

import { getDb } from "../db";
import {
  MINUTE_MS,
  TEMP_RANGES,
  bucketTemps,
  maxInto,
  tempPeaks,
  type TempPeak,
  type TempPoint,
  type TempRange,
} from "./temp-history";

const KEEP_MS = TEMP_RANGES["30z"].ms;
const PEAKS_SHOWN = 20;

// Minutul în curs, încă nescris.
let current: TempPoint | null = null;

export function recordTempSample(sample: TempPoint): void {
  // Fără niciun senzor (altă mașină) nu are ce salva.
  if ([sample.cpu, sample.gpu, sample.ram, sample.ssd].every((v) => v == null)) return;
  const ts = Math.floor(sample.ts / MINUTE_MS) * MINUTE_MS;
  if (current && current.ts !== ts) {
    const done = current;
    current = null;
    save(done);
  }
  current ??= { ts };
  maxInto(current, sample);
}

function save(p: TempPoint): void {
  const db = getDb();
  // La o repornire în același minut, rândul existent păstrează maximele.
  db.prepare(
    `INSERT INTO temp_history (ts, cpu, gpu, ram, ssd, load) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(ts) DO UPDATE SET
       cpu = max(coalesce(cpu, excluded.cpu), coalesce(excluded.cpu, cpu)),
       gpu = max(coalesce(gpu, excluded.gpu), coalesce(excluded.gpu, gpu)),
       ram = max(coalesce(ram, excluded.ram), coalesce(excluded.ram, ram)),
       ssd = max(coalesce(ssd, excluded.ssd), coalesce(excluded.ssd, ssd)),
       load = max(coalesce(load, excluded.load), coalesce(excluded.load, load))`,
  ).run(p.ts, p.cpu ?? null, p.gpu ?? null, p.ram ?? null, p.ssd ?? null, p.load ?? null);
  db.prepare("DELETE FROM temp_history WHERE ts < ?").run(p.ts - KEEP_MS);
}

export interface TempHistory {
  points: TempPoint[];
  // Cele mai recente întâi.
  peaks: TempPeak[];
  peakCount: number;
  // Primul minut salvat în perioadă; lipsește cât nu există date.
  since?: number;
}

export function readTempHistory(range: TempRange, now = Date.now()): TempHistory {
  const { ms, bucketMs } = TEMP_RANGES[range];
  const rows = getDb()
    .prepare("SELECT ts, cpu, gpu, ram, ssd, load FROM temp_history WHERE ts > ? ORDER BY ts")
    .all(now - ms) as unknown as Array<Record<keyof TempPoint, number | null>>;
  const minutes = rows.map(
    (r) =>
      Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)) as unknown as TempPoint,
  );
  const peaks = tempPeaks(minutes);
  return {
    points: bucketTemps(minutes, now - ms, now, bucketMs),
    peaks: peaks.slice(-PEAKS_SHOWN).reverse(),
    peakCount: peaks.length,
    since: minutes[0]?.ts,
  };
}
