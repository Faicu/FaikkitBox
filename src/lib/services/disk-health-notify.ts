// Notificarea adminului la apariția și rezolvarea unei probleme de disc.

import { getDb } from "../db";
import { logActivity } from "../activity-log";
import { getDiskProblems } from "./disk-health.server";

// Se anunță doar ce se vede de două ori la rând: la boot discurile se pot monta
// după aplicație.
let previous: string | null = null;
// Și în memorie: cu discul de sistem pe doar-citire jurnalul nu se scrie, iar
// aceeași notificare ar pleca la fiecare verificare.
let announced: string | null = null;

function lastAnnounced(): string {
  const last = getDb()
    .prepare(
      `SELECT meta FROM activity WHERE type IN ('disk_problem', 'disk_ok')
        ORDER BY rowid DESC LIMIT 1`,
    )
    .get() as { meta: string | null } | undefined;
  return last?.meta ? ((JSON.parse(last.meta) as { key?: string }).key ?? "") : "";
}

export async function checkDiskHealth(): Promise<void> {
  const problems = await getDiskProblems();
  const key = problems.join("; ");
  const confirmed = previous === key;
  previous = key;
  if (!confirmed) return;

  // Ultima stare anunțată stă în jurnal, ca un restart să nu repete mesajul.
  announced ??= lastAnnounced();
  if (announced === key) return;
  announced = key;

  const options = { tag: "disk-health" };
  if (key) await logActivity("disk_problem", `Aplicație blocată — ${key}`, { key }, options);
  else
    await logActivity(
      "disk_ok",
      "Discurile sunt în regulă, aplicația e deblocată",
      { key },
      options,
    );
}
