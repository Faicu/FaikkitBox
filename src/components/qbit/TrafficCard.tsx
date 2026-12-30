// Traficul qBittorrent: vitezele pe două cadrane, apoi totalurile, fiecare
// cifră o singură dată. Fără rație (userul a ales varianta, 30 dec. 2026).

import { formatBytes, formatSpeed } from "@/lib/format";
import type { QbitData } from "@/lib/services/qbittorrent";

// qBittorrent numără „sesiunea” de la ultima lui pornire.
function sessionLabel(startedAt: number | null | undefined) {
  if (!startedAt) return "De la pornire";
  const day = new Date(startedAt).toLocaleDateString("ro-RO", { day: "numeric", month: "short" });
  return `Din ${day}`;
}

// Logaritmic: liniar, câțiva MB/s pe o linie de 100 MB/s nici nu s-ar vedea.
const GAUGE_FLOOR = 10 * 1024;
// Fără niciun speedtest: o linie de 1 Gbps.
const DEFAULT_MAX = 125_000_000;

function gaugeFill(speed: number, max: number) {
  if (speed <= 0) return 0;
  const fill = Math.log(speed / GAUGE_FLOOR) / Math.log(max / GAUGE_FLOOR);
  return Math.min(1, Math.max(0.02, fill));
}

const RADIUS = 64;
const ARC = 2 * Math.PI * RADIUS * 0.75;

function Gauge({
  label,
  speed,
  max,
  tone,
}: {
  label: string;
  speed: number;
  max: number;
  tone: string;
}) {
  const [value, unit] = formatSpeed(speed).split(" ");
  const fill = gaugeFill(speed, max);
  const ring = {
    cx: 80,
    cy: 80,
    r: RADIUS,
    fill: "none",
    strokeWidth: 10,
    strokeLinecap: "round" as const,
    transform: "rotate(135 80 80)",
  };
  return (
    <svg
      viewBox="0 0 160 154"
      className={`min-w-0 flex-1 ${tone}`}
      role="img"
      aria-label={`${label}: ${value} ${unit}`}
    >
      <circle {...ring} className="stroke-muted/60" strokeDasharray={`${ARC} 999`} />
      {/* Rămâne în DOM și la 0, ca arcul să crească lin. */}
      <circle
        {...ring}
        stroke="currentColor"
        strokeDasharray={`${ARC * fill} 999`}
        className="transition-all duration-700 ease-out"
        style={{ opacity: fill > 0 ? 1 : 0, filter: "drop-shadow(0 0 7px currentColor)" }}
      />
      <circle
        cx={80}
        cy={80}
        r={50}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.3}
        strokeWidth={3}
        strokeDasharray="2 6"
      />
      <text
        x={80}
        y={83}
        textAnchor="middle"
        className="fill-foreground font-mono font-bold"
        fontSize={value.length > 4 ? 25 : 32}
      >
        {value}
      </text>
      <text x={80} y={103} textAnchor="middle" className="fill-muted-foreground" fontSize={12}>
        {unit}
      </text>
      <text x={80} y={148} textAnchor="middle" fill="currentColor" fontSize={11} letterSpacing={2}>
        {label}
      </text>
    </svg>
  );
}

function Totals({ label, dl, up }: { label: string; dl: number; up: number }) {
  return (
    <div className="flex-1 px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className="mt-1 flex flex-wrap justify-between gap-x-2 font-mono text-xs tabular-nums">
        <span className="text-sky-400">↓ {formatBytes(dl)}</span>
        <span className="text-emerald-400">↑ {formatBytes(up)}</span>
      </div>
    </div>
  );
}

export function TrafficCard({ data }: { data: QbitData }) {
  return (
    <div className="space-y-2">
      <div className="glass-card flex justify-center gap-2 rounded-2xl px-2 pb-1 pt-3">
        <Gauge
          label="DESCĂRCARE"
          speed={data.dlSpeed}
          max={data.lineSpeed?.down || DEFAULT_MAX}
          tone="max-w-44 text-sky-400"
        />
        <Gauge
          label="ÎNCĂRCARE"
          speed={data.upSpeed}
          max={data.lineSpeed?.up || DEFAULT_MAX}
          tone="max-w-44 text-emerald-400"
        />
      </div>
      <div className="glass-card flex divide-x divide-border rounded-2xl">
        <Totals label={sessionLabel(data.startedAt)} dl={data.sessionDl} up={data.sessionUp} />
        <Totals label="Total" dl={data.alltimeDl ?? 0} up={data.alltimeUp ?? 0} />
      </div>
      <div className="px-1 text-right text-[11px] text-muted-foreground tabular-nums">
        {formatBytes(data.freeSpaceOnDisk)} liberi
      </div>
    </div>
  );
}
