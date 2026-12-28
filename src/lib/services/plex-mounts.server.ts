// Montările văzute de procesul Plex (din containerul lui), citite din /proc:
// userul serviciului n-are nevoie de drepturi în plus.

import { readdir, readFile } from "node:fs/promises";

// /proc/<pid>/comm taie numele la 15 caractere.
const PLEX_COMM = "Plex Media Serv";

let pid: string | null = null;

const isPlex = async (id: string) =>
  (await readFile(`/proc/${id}/comm`, "utf8").catch(() => "")).trim() === PLEX_COMM;

async function findPlex(): Promise<string | null> {
  if (pid && (await isPlex(pid))) return pid;
  pid = null;
  for (const id of await readdir("/proc")) {
    if (/^\d+$/.test(id) && (await isPlex(id))) {
      pid = id;
      break;
    }
  }
  return pid;
}

// Null = Plex oprit sau necitibil: cât nu rulează, nu poate scana nimic.
export async function readPlexMountInfo(): Promise<string | null> {
  try {
    const id = await findPlex();
    return id ? await readFile(`/proc/${id}/mountinfo`, "utf8") : null;
  } catch {
    return null;
  }
}
