import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Trash2, Zap } from "lucide-react";

import { sqliteUtcMs } from "@/lib/format";
import { deleteReplacedTorrentNow } from "@/lib/media/media.functions";
import { deleteTimeLabel } from "./utils";

// Torrentele de episod înlocuite de un pachet de sezon, până se șterg.
export function ReplacedTorrents({
  items,
  canDelete,
  onDeleted,
}: {
  items: Array<{ torrentHash: string; label: string; deleteAfter: string }>;
  // Doar adminul poate șterge înainte de termen.
  canDelete: boolean;
  onDeleted: () => void;
}) {
  const deleteFn = useServerFn(deleteReplacedTorrentNow);
  // Confirmarea stă în rând: un dialog peste drawer îngheață ecranul.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (items.length === 0) return null;

  async function remove(torrentHash: string) {
    setBusy(torrentHash);
    const res = await deleteFn({ data: { torrentHash } }).catch((e) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : String(e),
    }));
    setBusy(null);
    setConfirming(null);
    if (!res.ok) toast.error("Nu am putut șterge", { description: res.error });
    else toast.success("Torrent șters");
    onDeleted();
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs">
      <div className="flex items-center gap-2 font-medium text-foreground">
        <Trash2 className="h-3.5 w-3.5 shrink-0 text-red-400" />
        Se șterg (înlocuite de pachet)
      </div>
      {items.map((item) => {
        // Randat doar după încărcarea din client, deci fără risc la hidratare.
        const due = sqliteUtcMs(item.deleteAfter) <= Date.now();
        const isBusy = busy === item.torrentHash;
        return (
          <div key={item.torrentHash} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 leading-snug">
                <div className="break-words text-foreground">{item.label}</div>
                <div className="text-[11px] text-muted-foreground">
                  {due ? "Se șterge acum…" : `Se șterge la ${deleteTimeLabel(item.deleteAfter)}`}
                </div>
              </div>
              {canDelete && !due && confirming !== item.torrentHash && (
                <button
                  type="button"
                  onClick={() => setConfirming(item.torrentHash)}
                  disabled={busy != null}
                  className="flex shrink-0 items-center gap-1 rounded-xl border border-border bg-muted/40 px-2.5 py-1.5 font-medium text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-40"
                >
                  <Zap className="h-3.5 w-3.5" />
                  Șterge acum
                </button>
              )}
            </div>
            {confirming === item.torrentHash && (
              <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-muted/40 p-2">
                <div className="text-[11px] text-muted-foreground">
                  N-au trecut 48 h de la descărcare — ștergerea acum poate conta ca hit and run.
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirming(null)}
                    disabled={isBusy}
                    className="flex-1 rounded-xl border border-border py-1.5 font-medium text-foreground transition-colors hover:bg-muted/60 disabled:opacity-40"
                  >
                    Renunță
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(item.torrentHash)}
                    disabled={isBusy}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-500/20 py-1.5 font-medium text-red-400 transition-colors hover:bg-red-500/30 disabled:opacity-40"
                  >
                    {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Da, șterge
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
