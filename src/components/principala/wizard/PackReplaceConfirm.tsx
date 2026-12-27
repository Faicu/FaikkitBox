// Confirmarea că un pachet de sezon șterge episoadele descărcate separat.

import type { PackReplacement } from "@/lib/media/media";
import { formatBytes, sqliteUtcMs } from "@/lib/format";

function when(r: PackReplacement): string {
  if (r.downloading) return "descărcarea se anulează după 48h, sau imediat dacă nu e pe tracker";
  if (!r.keptUntil) return "se șterge după ce apare pachetul";
  const until = new Date(sqliteUtcMs(r.keptUntil)).toLocaleString("ro-RO", {
    timeZone: "Europe/Bucharest",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `se șterge la ${until}, sau mai devreme dacă nu mai e pe tracker`;
}

export function PackReplaceConfirm({
  episodes,
  loading,
  failed,
  onRetry,
  onAccept,
  onCancel,
}: {
  episodes: PackReplacement[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const button = "flex-1 rounded-xl border py-2 text-sm transition-colors";
  if (loading) {
    return <div className="text-xs text-muted-foreground">Verific ce episoade ai deja…</div>;
  }
  return (
    <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
      <div className="text-sm font-semibold text-amber-200">
        {failed ? "Nu am putut verifica episoadele" : "Înlocuiești episoadele pe care le ai?"}
      </div>
      {!failed && (
        <>
          <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-muted-foreground">
            {episodes.map((r) => (
              <li key={r.episode}>
                <span className="font-medium text-foreground">
                  E{String(r.episode).padStart(2, "0")}
                </span>
                {" · "}
                {r.quality}
                {r.sizeBytes > 0 && ` · ${formatBytes(r.sizeBytes)}`}
                {r.addedBy && ` · adăugat de ${r.addedBy}`}
                <div>{when(r)}</div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-amber-300">
            Torrentele lor separate se șterg; rămân episoadele din pachet.
          </p>
        </>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className={`${button} border-border text-muted-foreground hover:bg-muted`}
        >
          Renunță
        </button>
        <button
          type="button"
          onClick={failed ? onRetry : onAccept}
          className={`${button} border-amber-500/40 bg-amber-500/20 font-medium text-amber-200 hover:bg-amber-500/30`}
        >
          {failed ? "Reîncearcă" : "Da, le înlocuiesc"}
        </button>
      </div>
    </div>
  );
}
