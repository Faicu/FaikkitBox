// ---------------------------------------------------------------------------
// Restart și Update pentru Plex, Immich, qBittorrent și Ubuntu — un singur
// mecanism. Comanda rulează în fundal pe server, iar starea și ieșirea stau în
// `service_jobs`: rulată în cererea HTTP, era tăiată de Cloudflare la un update
// lung, iar jurnalul se pierdea. O singură acțiune odată, pe toate serviciile
// (un `apt-get upgrade` poate atinge docker).
//
// Comenzile trebuie să existe identic în /etc/sudoers.d/faikkitbox
// (model: deploy/hardening/faikkitbox.sudoers.example).
// Server-only (node:child_process).
// ---------------------------------------------------------------------------

import { spawn } from "node:child_process";
import { getDb } from "../db";
import { pluralRo } from "../format";
import { VERSIONS_CACHE_KEY } from "./versions";
import {
  JOB_OUTPUT_VISIBLE_MS,
  jobLabel,
  SERVICE_LABELS,
  type JobKind,
  type JobStatus,
  type ServiceJob,
  type ServiceKey,
} from "./service-meta";

type Step = { argv: string[]; env?: Record<string, string> } | { sleepMs: number };

const PLEX_COMPOSE = process.env.PLEX_COMPOSE_FILE ?? "/root/plex/docker-compose.yml";
const IMMICH_COMPOSE = process.env.IMMICH_COMPOSE_FILE ?? "/root/immich-app/docker-compose.yml";

const compose = (file: string, ...args: string[]): Step => ({
  argv: ["sudo", "-n", "/usr/bin/docker", "compose", "-f", file, ...args],
});

// Montarea prin systemd (PID 1): un `mount` pornit din serviciu ar rămâne în
// namespace-ul lui, iar Plex ar vedea tot folderul gol. Containerele se repornesc
// ca să vadă discul; primul pas eșuat oprește restul.
function mountSteps(unit: string): Step[] {
  return [
    { argv: ["sudo", "-n", "/usr/bin/systemctl", "start", unit] },
    { argv: ["/usr/bin/systemctl", "is-active", unit] },
    compose(PLEX_COMPOSE, "restart"),
  ];
}

// null = acțiune inexistentă (qBittorrent nu se actualizează din aplicație;
// repornirea Ubuntu e separată).
export function jobSteps(service: ServiceKey, kind: JobKind): Step[] | null {
  switch (`${service}:${kind}`) {
    case "ssd:restart":
      return mountSteps("media-ssd2tb.mount");
    case "hdd:restart":
      return [...mountSteps("media-hddextern.mount"), compose(IMMICH_COMPOSE, "restart")];
    case "plex:restart":
      return [compose(PLEX_COMPOSE, "restart")];
    case "plex:update":
      // Imaginea `beta` își instalează singură ultima versiune Plex la pornire,
      // deci containerul se recreează chiar fără imagine nouă. `pull` întâi, cu
      // Plex încă pornit — oprirea durează cât repornirea.
      return [compose(PLEX_COMPOSE, "pull"), compose(PLEX_COMPOSE, "up", "-d", "--force-recreate")];
    case "immich:restart":
      return [compose(IMMICH_COMPOSE, "restart")];
    case "immich:update":
      // `up -d` recreează doar containerele cu imagine nouă.
      return [compose(IMMICH_COMPOSE, "pull"), compose(IMMICH_COMPOSE, "up", "-d")];
    case "qbit:restart":
      return [
        { argv: ["sudo", "-n", "/usr/bin/resolvectl", "flush-caches"] },
        { sleepMs: 2000 },
        { argv: ["sudo", "-n", "/usr/bin/systemctl", "restart", "qbittorrent-nox"] },
      ];
    case "ubuntu:update": {
      // Fără întrebări: configurările modificate local rămân (confold), restul
      // se înlocuiesc (confdef). DEBIAN_FRONTEND trece prin env_keep din sudoers.
      const env = { DEBIAN_FRONTEND: "noninteractive" };
      return [
        { argv: ["sudo", "-n", "/usr/bin/apt-get", "update"], env },
        {
          argv: [
            "sudo",
            "-n",
            "/usr/bin/apt-get",
            "-y",
            "-o",
            "Dpkg::Options::=--force-confdef",
            "-o",
            "Dpkg::Options::=--force-confold",
            "upgrade",
          ],
          env,
        },
      ];
    }
    default:
      return null;
  }
}

const OUTPUT_LIMIT = 64_000;
const STEP_TIMEOUT_MS = 30 * 60_000;

function rowToJob(r: Record<string, unknown>): ServiceJob {
  return {
    id: Number(r.id),
    service: r.service as ServiceKey,
    kind: r.kind as JobKind,
    status: r.status as JobStatus,
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string | null) ?? null,
    exitCode: r.exit_code == null ? null : Number(r.exit_code),
    output: String(r.output ?? ""),
  };
}

export function runningJob(): ServiceJob | null {
  const r = getDb()
    .prepare("SELECT * FROM service_jobs WHERE status = 'running' ORDER BY id DESC LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  return r ? rowToJob(r) : null;
}

// Plex repornește prin Update/Restart de la noi: cât rulează acțiunea și un
// minut după ea, indisponibilitatea lui e așteptată, nu o eroare de raportat.
const PLEX_RESTART_GRACE_MS = 60_000;

export function plexRestartExpected(now = Date.now()): boolean {
  const r = getDb()
    .prepare(
      `SELECT status, finished_at FROM service_jobs
       WHERE service IN ('plex', 'ssd', 'hdd') ORDER BY id DESC LIMIT 1`,
    )
    .get() as { status: string; finished_at: string | null } | undefined;
  if (!r) return false;
  if (r.status === "running") return true;
  return r.finished_at !== null && now - Date.parse(r.finished_at) < PLEX_RESTART_GRACE_MS;
}

// Ultima acțiune a fiecărui serviciu. Cerută la 2s cât rulează, deci ieșirea
// (până la 64 KB) se trimite doar cât e de afișat.
export function latestJobs(): Partial<Record<ServiceKey, ServiceJob>> {
  const rows = getDb()
    .prepare(
      `SELECT * FROM service_jobs WHERE id IN (SELECT MAX(id) FROM service_jobs GROUP BY service)`,
    )
    .all() as Record<string, unknown>[];
  const now = Date.now();
  return Object.fromEntries(
    rows.map((r) => {
      const job = rowToJob(r);
      const stale =
        job.finishedAt != null && now - new Date(job.finishedAt).getTime() >= JOB_OUTPUT_VISIBLE_MS;
      return [job.service, stale ? { ...job, output: "" } : job];
    }),
  );
}

// Istoricul complet stă în jurnal; aici contează doar ultimele acțiuni.
const KEEP_JOBS = 50;

// La final: tabela nu crește la nesfârșit, iar versiunile se recitesc —
// butonul Update dispare singur.
async function afterJob(): Promise<void> {
  getDb()
    .prepare(
      `DELETE FROM service_jobs WHERE id NOT IN (SELECT id FROM service_jobs ORDER BY id DESC LIMIT ?)`,
    )
    .run(KEEP_JOBS);
  const { invalidateCached } = await import("../services/shared");
  invalidateCached(VERSIONS_CACHE_KEY);
}

// Mesajul din jurnal — același tipar pentru toate.
function jobMessage(
  service: ServiceKey,
  kind: JobKind,
  status: JobStatus,
  output: string,
  exitCode: number | null,
): string {
  const name = SERVICE_LABELS[service];
  let msg: string;
  if (service === "ssd" || service === "hdd") {
    msg = `${jobLabel(service, kind)} din aplicație`;
  } else if (kind === "restart") {
    msg =
      service === "qbit"
        ? "qBittorrent a fost repornit (cache DNS curățat)"
        : service === "ubuntu"
          ? "Ubuntu: sistemul se repornește"
          : `${name} a fost repornit`;
  } else if (service === "ubuntu") {
    const n = /(\d+) upgraded/.exec(output)?.[1];
    msg = n
      ? `Ubuntu actualizat: ${pluralRo(Number(n), "pachet", "pachete")}`
      : "Ubuntu actualizat";
  } else {
    msg = `${name} a fost actualizat`;
  }
  if (status === "failed") return `${msg} — EȘUAT${exitCode != null ? ` (exit ${exitCode})` : ""}`;
  if (status === "interrupted")
    return `${jobLabel(service, kind)} — întrerupt de o repornire a aplicației`;
  return msg;
}

async function logJob(job: {
  service: ServiceKey;
  kind: JobKind;
  status: JobStatus;
  output: string;
  exitCode: number | null;
}): Promise<void> {
  const { logActivity } = await import("../activity-log");
  const type =
    job.kind === "restart"
      ? "service_restart"
      : job.service === "ubuntu"
        ? "ubuntu_update"
        : "service_update";
  await logActivity(type, jobMessage(job.service, job.kind, job.status, job.output, job.exitCode), {
    service: job.service,
    kind: job.kind,
    ok: job.status === "ok",
  });
}

export class JobRejected extends Error {}

// Pornește acțiunea și întoarce imediat id-ul; restul se vede în service_jobs.
export async function startServiceJob(service: ServiceKey, kind: JobKind): Promise<number> {
  const busy = runningJob();
  if (busy) throw new JobRejected(`Rulează deja: ${jobLabel(busy.service, busy.kind)}`);

  if (service === "ubuntu" && kind === "restart") return rebootUbuntu();

  const steps = jobSteps(service, kind);
  if (!steps) throw new JobRejected(`${jobLabel(service, kind)} nu există`);

  const db = getDb();
  const id = Number(
    db
      .prepare(
        `INSERT INTO service_jobs (service, kind, status, started_at) VALUES (?, ?, 'running', ?)`,
      )
      .run(service, kind, new Date().toISOString()).lastInsertRowid,
  );
  void runSteps(id, service, kind, steps);
  return id;
}

async function runSteps(id: number, service: ServiceKey, kind: JobKind, steps: Step[]) {
  const db = getDb();
  let output = "";
  let dirty = false;
  const flush = () => {
    if (!dirty) return;
    dirty = false;
    db.prepare("UPDATE service_jobs SET output = ? WHERE id = ?").run(output, id);
  };
  const append = (text: string) => {
    output += text;
    if (output.length > OUTPUT_LIMIT) output = `…\n${output.slice(-OUTPUT_LIMIT)}`;
    dirty = true;
  };
  // Ieșirea apare live în pagină, dar scrisă în DB cel mult o dată pe secundă.
  const ticker = setInterval(flush, 1000);

  let exitCode = 0;
  try {
    for (const step of steps) {
      if ("sleepMs" in step) {
        append(`[pauză ${step.sleepMs / 1000}s]\n`);
        await new Promise((r) => setTimeout(r, step.sleepMs));
        continue;
      }
      append(`$ ${(step.argv[0] === "sudo" ? step.argv.slice(2) : step.argv).join(" ")}\n`);
      exitCode = await runStep(step, append);
      if (exitCode !== 0) break;
    }
  } catch (e) {
    append(`\n${(e as Error).message}\n`);
    exitCode = exitCode || 1;
  } finally {
    clearInterval(ticker);
  }

  const status: JobStatus = exitCode === 0 ? "ok" : "failed";
  db.prepare(
    "UPDATE service_jobs SET status = ?, finished_at = ?, exit_code = ?, output = ? WHERE id = ?",
  ).run(status, new Date().toISOString(), exitCode, output, id);
  await logJob({ service, kind, status, output, exitCode });
  await afterJob();
}

function runStep(
  step: { argv: string[]; env?: Record<string, string> },
  append: (t: string) => void,
): Promise<number> {
  return new Promise((resolve) => {
    const [cmd, ...args] = step.argv;
    const child = spawn(cmd, args, {
      env: { ...process.env, LC_ALL: "C", ...step.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      append(`\n[oprit după ${STEP_TIMEOUT_MS / 60_000} minute]\n`);
      child.kill("SIGTERM");
    }, STEP_TIMEOUT_MS);
    child.stdout.on("data", (d: Buffer) => append(d.toString()));
    child.stderr.on("data", (d: Buffer) => append(d.toString()));
    child.on("error", (e) => {
      clearTimeout(timer);
      append(`${e.message}\n`);
      resolve(1);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

// Repornirea omoară și procesul nostru, deci totul se scrie ÎNAINTE; dacă sudo
// o refuză, starea se corectează imediat.
async function rebootUbuntu(): Promise<number> {
  const { readUbuntuStatus } = await import("./ubuntu-status");
  const st = await readUbuntuStatus();
  if (!st.rebootRequired) throw new JobRejected("Sistemul nu cere repornire");

  const db = getDb();
  const now = new Date().toISOString();
  const output = `$ systemctl reboot\nPachete care au cerut repornirea: ${st.rebootPackages.join(", ") || "—"}\n`;
  const id = Number(
    db
      .prepare(
        `INSERT INTO service_jobs (service, kind, status, started_at, finished_at, exit_code, output)
         VALUES ('ubuntu', 'restart', 'ok', ?, ?, 0, ?)`,
      )
      .run(now, now, output).lastInsertRowid,
  );
  await logJob({ service: "ubuntu", kind: "restart", status: "ok", output, exitCode: 0 });

  // Câteva secunde, ca răspunsul să ajungă la pagină înainte să cadă totul.
  setTimeout(() => {
    runStep({ argv: ["sudo", "-n", "/usr/bin/systemctl", "reboot"] }, () => {}).then((code) => {
      if (code === 0) return;
      db.prepare(
        "UPDATE service_jobs SET status = 'failed', exit_code = ?, output = output || ? WHERE id = ?",
      ).run(code, `\nsudo a refuzat repornirea (exit ${code})\n`, id);
      void logJob({ service: "ubuntu", kind: "restart", status: "failed", output, exitCode: code });
    });
  }, 3000);
  return id;
}

// La pornire: o acțiune rămasă „running” a murit cu procesul anterior.
export async function markInterruptedJobs(): Promise<void> {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM service_jobs WHERE status = 'running'").all() as Record<
    string,
    unknown
  >[];
  for (const r of rows) {
    const job = rowToJob(r);
    db.prepare("UPDATE service_jobs SET status = 'interrupted', finished_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      job.id,
    );
    await logJob({ ...job, status: "interrupted" });
  }
  if (rows.length > 0) await afterJob();
}
