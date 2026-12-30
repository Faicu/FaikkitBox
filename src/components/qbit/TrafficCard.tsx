// Toate cifrele de trafic ale qBittorrent într-un singur tabel, fiecare o
// singură dată (userul, 30 dec. 2026: cardurile separate le repetau).

import { ArrowDown, ArrowUp, HardDrive } from "lucide-react";

import { formatBytes, formatSpeed } from "@/lib/format";
import type { QbitData } from "@/lib/services/qbittorrent";

// qBittorrent numără „sesiunea” de la ultima lui pornire.
function sessionLabel(startedAt: number | null | undefined) {
  if (!startedAt) return "De la pornire";
  const day = new Date(startedAt).toLocaleDateString("ro-RO", { day: "numeric", month: "short" });
  return `Din ${day}`;
}

function totalRatio(dl: number, up: number) {
  if (dl > 0) return (up / dl).toFixed(2);
  return up > 0 ? "∞" : "0.00";
}

export function TrafficCard({ data }: { data: QbitData }) {
  const totalDl = data.alltimeDl ?? 0;
  const totalUp = data.alltimeUp ?? 0;
  const rows = [
    { label: "Acum", dl: formatSpeed(data.dlSpeed), up: formatSpeed(data.upSpeed) },
    {
      label: sessionLabel(data.startedAt),
      dl: formatBytes(data.sessionDl),
      up: formatBytes(data.sessionUp),
    },
    { label: "Total", dl: formatBytes(totalDl), up: formatBytes(totalUp) },
  ];
  return (
    <div className="glass-card rounded-2xl p-3">
      <table className="w-full table-fixed tabular-nums">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-muted-foreground">
            <th className="w-[30%]">
              <span className="sr-only">Perioada</span>
            </th>
            <th className="pb-1 text-right font-normal">
              <ArrowDown className="mr-1 inline h-3.5 w-3.5 text-sky-400" />
              Descărcat
            </th>
            <th className="pb-1 text-right font-normal">
              <ArrowUp className="mr-1 inline h-3.5 w-3.5 text-emerald-400" />
              Încărcat
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.label}>
              <th className="py-2 text-left text-xs font-normal text-muted-foreground">
                {r.label}
              </th>
              <td className="py-2 text-right text-lg font-semibold text-foreground">{r.dl}</td>
              <td className="py-2 text-right text-lg font-semibold text-foreground">{r.up}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between border-t border-border pt-2 text-xs text-muted-foreground tabular-nums">
        <span>Rație totală {totalRatio(totalDl, totalUp)}</span>
        <span className="flex items-center gap-1">
          <HardDrive className="h-3.5 w-3.5 text-sky-400" />
          {formatBytes(data.freeSpaceOnDisk)} liberi
        </span>
      </div>
    </div>
  );
}
