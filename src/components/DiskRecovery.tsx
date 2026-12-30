import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronRight, Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ServiceJobOutput } from "./ServiceHeaderActions";
import { adminStatusQuery, serviceJobsQuery } from "@/lib/queries";
import {
  getDiskErrors,
  getDiskReport,
  startDiskAction,
} from "@/lib/services/disk-recovery.functions";
import type { DiskAction } from "@/lib/services/disk-recovery-plan";

const ACTIONS: Record<DiskAction, { label: string; confirm: string }> = {
  "mount-ssd": {
    label: "Montează SSD-ul",
    confirm: "Montezi SSD-ul de 2 TB?\n\nDupă montare se repornește Plex.",
  },
  "mount-hdd": {
    label: "Montează HDD-ul",
    confirm: "Montezi HDD-ul extern?\n\nDupă montare se repornesc Plex și Immich.",
  },
  "restart-plex": { label: "Repornește Plex", confirm: "Repornești Plex?" },
  reboot: {
    label: "Repornește serverul",
    confirm:
      "Repornești tot serverul?\n\nDacă nu revine singur, trebuie să fie cineva lângă el ca să-l pornească.",
  },
};

const BUTTON =
  "rounded-xl border border-border px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50";

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copiat");
  } catch {
    toast.error("Nu s-a putut copia");
  }
}

function useDiskReport() {
  return useQuery({
    queryKey: ["diskReport"],
    queryFn: () => getDiskReport(),
    refetchInterval: (q) => (q.state.data?.steps.length ? 5_000 : 30_000),
  });
}

/** Lângă titlul „Discuri”. */
export function DiskStatusBadge() {
  const data = useDiskReport().data;
  if (!data) return null;
  const broken = data.steps.length > 0;
  const Icon = broken ? AlertTriangle : CheckCircle2;
  return (
    <span
      className={`ml-auto flex items-center gap-1 normal-case tracking-normal ${broken ? "text-red-400" : "text-emerald-400"}`}
    >
      <Icon className="h-3.5 w-3.5" />
      {broken ? "Probleme, vezi sus" : "În regulă"}
    </span>
  );
}

/** Rândul din josul cardului „Discuri”. */
export function DiskErrors() {
  const [open, setOpen] = useState(false);
  const errors = useQuery({
    queryKey: ["diskErrors"],
    queryFn: () => getDiskErrors(),
    enabled: open,
  });
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-xs text-muted-foreground hover:text-foreground"
      >
        Erori recente
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open &&
        (errors.isFetching ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-black/40 p-2 text-[11px] text-muted-foreground">
            {errors.isError
              ? (errors.error as Error).message
              : errors.data?.join("\n") || "Nicio eroare de disc de la pornire."}
          </pre>
        ))}
    </div>
  );
}

/** Panoul de sus: apare doar când un disc are probleme. */
export function DiskRecovery() {
  const qc = useQueryClient();
  const report = useDiskReport();
  const run = useMutation({
    mutationFn: (action: DiskAction) => startDiskAction({ data: { action } }),
    onSuccess: (res) => {
      if (!res.ok) toast.error(res.error);
      else toast("Acțiunea a pornit");
      void qc.invalidateQueries({ queryKey: ["diskReport"] });
      void qc.invalidateQueries({ queryKey: serviceJobsQuery.queryKey });
      void qc.invalidateQueries({ queryKey: adminStatusQuery.queryKey });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const data = report.data;
  if (!data) return null;
  const broken = data.steps.length > 0;

  return (
    <>
      {broken && (
        <section id="discuri" className="space-y-3 rounded-2xl glass-card p-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 text-red-400" />
            Rezolvare discuri
          </div>

          <ul className="space-y-1 text-xs">
            {data.disks.map((d) => (
              <li key={d.label} className={d.problem ? "text-red-300" : "text-muted-foreground"}>
                {d.problem ?? `${d.label}: în regulă`}
              </li>
            ))}
          </ul>

          {data.steps.map((s) => (
            <div key={s.problem} className="space-y-2 rounded-xl border border-red-500/30 p-3">
              <div className="text-sm font-medium">{s.title}</div>
              <p className="text-xs text-muted-foreground">{s.text}</p>
              {s.commands?.map((c) => (
                <div key={c.command} className="space-y-1">
                  {c.note && <div className="text-[11px] text-muted-foreground">{c.note}</div>}
                  <div className="relative rounded-lg bg-black/40 p-2 pr-10">
                    <pre className="whitespace-pre-wrap break-all text-[11px]">{c.command}</pre>
                    <button
                      type="button"
                      aria-label="Copiază comanda"
                      onClick={() => void copy(c.command)}
                      className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                    >
                      <Copy className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {s.actions.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={BUTTON}
                    disabled={run.isPending}
                    onClick={() => {
                      if (confirm(ACTIONS[a].confirm)) run.mutate(a);
                    }}
                  >
                    {ACTIONS[a].label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* În afara panoului: rezultatul montării rămâne vizibil și după ce problema dispare. */}
      <ServiceJobOutput service="ssd" />
      <ServiceJobOutput service="hdd" />
      {broken && <ServiceJobOutput service="plex" />}
    </>
  );
}
