// Temperaturile salvate (24 h / 7 zile / 30 zile): graficul maximelor și lista
// vârfurilor procesorului, ca să se vadă dacă se repetă.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { countRo } from "@/lib/format";
import { tempHistoryQuery } from "@/lib/queries";
import {
  MINUTE_MS,
  PEAK_TEMP,
  TEMP_RANGES,
  type TempPeak,
  type TempPoint,
  type TempRange,
} from "@/lib/services/temp-history";

const SERIES = [
  { key: "cpu", label: "Procesor", color: "text-amber-400" },
  { key: "gpu", label: "Video", color: "text-fuchsia-400" },
  { key: "ram", label: "RAM", color: "text-sky-400" },
  { key: "ssd", label: "SSD", color: "text-emerald-400" },
] as const;

const W = 100;
const H = 60;

const time = (ts: number) =>
  new Date(ts).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });
const day = (ts: number) =>
  new Date(ts).toLocaleDateString("ro-RO", { day: "numeric", month: "short" });
const dayTime = (ts: number) => `${day(ts)}, ${time(ts)}`;

export function TempHistory() {
  const [range, setRange] = useState<TempRange>("24h");
  const { data, isError } = useQuery(tempHistoryQuery(range));

  return (
    <div className="space-y-3 rounded-2xl glass-card p-3">
      <div className="flex gap-1">
        {(Object.keys(TEMP_RANGES) as TempRange[]).map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={r === range}
            onClick={() => setRange(r)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              r === range
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {TEMP_RANGES[r].label}
          </button>
        ))}
      </div>

      {!data ? (
        isError ? (
          <p className="text-xs text-red-400">Istoricul nu a putut fi citit.</p>
        ) : (
          <div className="h-32 skeleton-sweep rounded-xl" />
        )
      ) : data.since == null ? (
        <p className="text-xs text-muted-foreground">
          Încă nu sunt date. Prima valoare apare după un minut.
        </p>
      ) : (
        <>
          <TempChart key={range} points={data.points} range={range} />
          <p className="text-[11px] text-muted-foreground">Date din {dayTime(data.since)}.</p>
          <Peaks peaks={data.peaks} count={data.peakCount} />
        </>
      )}
    </div>
  );
}

function TempChart({ points, range }: { points: TempPoint[]; range: TempRange }) {
  const [picked, setPicked] = useState<number | null>(null);
  const series = SERIES.filter((s) => points.some((p) => p[s.key] != null));
  const values = points.flatMap((p) => series.flatMap((s) => p[s.key] ?? []));
  // Scară în trepte de 10 °C, cu pragul de vârf mereu vizibil.
  const min = Math.floor(Math.min(...values) / 10) * 10;
  const max = Math.ceil(Math.max(PEAK_TEMP + 5, ...values) / 10) * 10;
  const n = points.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : W);
  const y = (v: number) => H - ((v - min) / (max - min)) * H;

  // Un punct fără vecini se desenează ca o liniuță (altfel nu s-ar vedea).
  const path = (key: (typeof SERIES)[number]["key"]) => {
    let d = "";
    let pen = false;
    points.forEach((p, i) => {
      const v = p[key];
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(2)},${y(v).toFixed(2)}`;
      if (!pen && points[i + 1]?.[key] == null) d += "h0.4";
      pen = true;
    });
    return d;
  };

  const shown = picked != null ? points[picked] : undefined;
  const stamp = range === "24h" ? time : day;

  return (
    <div className="space-y-1">
      {/* Atingere / mouse pe grafic: valorile din intervalul respectiv. */}
      <div className="min-h-8 text-[11px] tabular-nums">
        {shown ? (
          <>
            <span className="text-muted-foreground">{dayTime(shown.ts)}</span>
            {series.map((s) => (
              <span key={s.key} className={`ml-2 whitespace-nowrap ${s.color}`}>
                {s.label} {shown[s.key] != null ? `${shown[s.key]!.toFixed(0)}°` : "—"}
              </span>
            ))}
          </>
        ) : (
          <>
            {series.map((s) => (
              <span key={s.key} className={`mr-3 whitespace-nowrap ${s.color}`}>
                ● {s.label}
              </span>
            ))}
            <span className="text-muted-foreground">
              maxime pe {bucketLabel(TEMP_RANGES[range].bucketMs)}
            </span>
          </>
        )}
      </div>
      <div className="flex gap-1.5">
        <div className="flex flex-col justify-between text-[10px] tabular-nums text-muted-foreground">
          <span>{max}°</span>
          <span>{min}°</span>
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Graficul temperaturilor"
          className="block h-32 w-full touch-pan-y"
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - box.left) / box.width) * (n - 1));
            setPicked(Math.max(0, Math.min(n - 1, i)));
          }}
          onPointerDown={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - box.left) / box.width) * (n - 1));
            setPicked(Math.max(0, Math.min(n - 1, i)));
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setPicked(null);
          }}
        >
          <line
            x1={0}
            x2={W}
            y1={y(PEAK_TEMP)}
            y2={y(PEAK_TEMP)}
            className="stroke-red-400/60"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
          {picked != null && (
            <line
              x1={x(picked)}
              x2={x(picked)}
              y1={0}
              y2={H}
              className="stroke-muted-foreground/50"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {series.map((s) => (
            <path
              key={s.key}
              d={path(s.key)}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className={s.color}
            />
          ))}
        </svg>
      </div>
      <div className="flex justify-between pl-6 text-[10px] tabular-nums text-muted-foreground">
        <span>{stamp(points[0].ts)}</span>
        <span>{stamp(points[Math.floor(n / 2)].ts)}</span>
        <span>acum</span>
      </div>
    </div>
  );
}

const bucketLabel = (ms: number) =>
  ms < 3600_000 ? `${ms / MINUTE_MS} min` : ms === 3600_000 ? "oră" : `${ms / 3600_000} ore`;

function Peaks({ peaks, count }: { peaks: TempPeak[]; count: number }) {
  if (count === 0) {
    return <p className="text-xs text-emerald-400">Niciun vârf de {PEAK_TEMP} °C sau mai mult.</p>;
  }
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-amber-400">
        {countRo(count, "vârf", "vârfuri")} de {PEAK_TEMP} °C sau mai mult
        {count > peaks.length && `, ultimele ${peaks.length}:`}
      </p>
      <ul className="max-h-48 divide-y divide-border overflow-y-auto text-xs tabular-nums">
        {peaks.map((p) => (
          <li key={p.start} className="flex justify-between gap-2 py-1">
            <span>
              {dayTime(p.start)}
              {p.end > p.start && ` · ${(p.end - p.start) / MINUTE_MS + 1} min`}
            </span>
            <span className="shrink-0 text-muted-foreground">
              <span className="text-amber-400">{p.max.toFixed(0)}°C</span>
              {p.load != null && ` · CPU ${p.load.toFixed(0)}%`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
