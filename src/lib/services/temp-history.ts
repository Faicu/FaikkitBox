// Istoricul temperaturilor din pagina Sistem: calcule pure (sigure și în client).

import { CPU_TEMP_LIMITS } from "./host-warnings";

// Un minut salvat (sau un interval de mai multe minute): mereu maximele, ca un
// vârf de câteva secunde să nu dispară în medie.
export interface TempPoint {
  ts: number;
  cpu?: number;
  gpu?: number;
  ram?: number;
  ssd?: number;
  // Încărcarea maximă a procesorului (%), ca să se vadă de ce a urcat.
  load?: number;
}

// Un episod peste prag: minute consecutive în care procesorul a atins pragul.
export interface TempPeak {
  start: number;
  end: number;
  max: number;
  load?: number;
}

export const TEMP_RANGES = {
  "24h": { label: "24 h", ms: 24 * 3600_000, bucketMs: 10 * 60_000 },
  "7z": { label: "7 zile", ms: 7 * 24 * 3600_000, bucketMs: 3600_000 },
  "30z": { label: "30 zile", ms: 30 * 24 * 3600_000, bucketMs: 4 * 3600_000 },
} as const;

export type TempRange = keyof typeof TEMP_RANGES;

export const PEAK_TEMP = CPU_TEMP_LIMITS[0];
export const MINUTE_MS = 60_000;

const KEYS = ["cpu", "gpu", "ram", "ssd", "load"] as const;

export function maxInto(target: TempPoint, p: TempPoint): void {
  for (const k of KEYS) {
    const v = p[k];
    if (v != null && !(target[k]! >= v)) target[k] = v;
  }
}

// Intervale egale pe toată perioada; cele fără date (server oprit) rămân goale,
// ca graficul să arate gol, nu o linie dreaptă peste el.
export function bucketTemps(
  points: TempPoint[],
  from: number,
  to: number,
  bucketMs: number,
): TempPoint[] {
  const first = Math.floor(from / bucketMs) * bucketMs;
  const out: TempPoint[] = [];
  for (let ts = first; ts <= to; ts += bucketMs) out.push({ ts });
  for (const p of points) {
    const bucket = out[Math.floor((p.ts - first) / bucketMs)];
    if (bucket) maxInto(bucket, p);
  }
  return out;
}

// `points` în ordine cronologică. Un singur minut sub prag nu rupe episodul.
export function tempPeaks(points: TempPoint[], limit: number = PEAK_TEMP): TempPeak[] {
  const peaks: TempPeak[] = [];
  for (const p of points) {
    if (p.cpu == null || p.cpu < limit) continue;
    const last = peaks.at(-1);
    if (last && p.ts - last.end <= 2 * MINUTE_MS) {
      last.end = p.ts;
      last.max = Math.max(last.max, p.cpu);
      if (p.load != null) last.load = Math.max(last.load ?? 0, p.load);
    } else {
      peaks.push({ start: p.ts, end: p.ts, max: p.cpu, load: p.load });
    }
  }
  return peaks;
}
