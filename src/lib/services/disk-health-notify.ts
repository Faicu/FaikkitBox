// Notificarea adminului la apariția și rezolvarea unei probleme de disc.

import { getDb } from "../db";
import { logActivity } from "../activity-log";
import { getDiskProblems } from "./disk-health.server";

// Se anunță doar ce se vede de două ori la rând: la boot discurile se pot monta
// după aplicație.
let previous: string | null = null;

export async function checkDiskHealth(): Promise<void> {
  const problems = await getDiskProblems();
  const key = problems.join("; ");
  const confirmed = previous === key;
  previous = key;
  if (!confirmed) return;

  // Ultima stare anunțată stă în jurnal, ca un restart să nu repete mesajul.
  const last = getDb()
    .prepare(
      `SELECT meta FROM activity WHERE type IN ('disk_problem', 'disk_ok')
        ORDER BY rowid DESC LIMIT 1`,
    )
    .get() as { meta: string | null } | undefined;
  const announced = last?.meta ? ((JSON.parse(last.meta) as { key?: string }).key ?? "") : "";
  if (announced === key) return;

  if (key) await logActivity("disk_problem", `Aplicație blocată — ${key}`, { key });
  else await logActivity("disk_ok", "Discurile sunt în regulă, aplicația e deblocată", { key });
}
