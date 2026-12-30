// De când rulează qBittorrent: de atunci numără „sesiunea” lui, iar API-ul nu
// spune momentul. Server-only.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Ms de la epocă; null dacă procesul nu rulează pe mașina asta.
export async function qbitStartedAt(): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "etimes=", "-C", "qbittorrent-nox"], {
      timeout: 2000,
    });
    const seconds = Number(stdout.trim().split("\n")[0]);
    return seconds > 0 ? Date.now() - seconds * 1000 : null;
  } catch {
    return null;
  }
}
