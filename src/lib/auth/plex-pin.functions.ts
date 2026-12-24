import { createServerFn } from "@tanstack/react-start";

const WINDOW_MS = 60 * 60_000;
// Pornirile sunt rare; verificările se repetă la câteva secunde cât omul se
// autentifică în fereastra Plex.
const START_MAX_PER_IP = 10;
const CHECK_MAX_PER_IP = 600;

async function allowed(kind: string, max: number): Promise<boolean> {
  const { hitRateLimit } = await import("./rate-limit");
  const { getClientIp } = await import("../client-ip.server");
  return hitRateLimit(`${kind}:ip:${await getClientIp()}`, max, WINDOW_MS).allowed;
}

export const startPlexLookup = createServerFn({ method: "POST" }).handler(async () => {
  if (!(await allowed("plex-pin-start", START_MAX_PER_IP))) {
    return { ok: false as const, error: "Prea multe încercări. Reîncearcă mai târziu." };
  }
  const { createPlexPin } = await import("./plex-pin.server");
  return { ok: true as const, pin: await createPlexPin() };
});

export type PlexLookupResult =
  | { status: "waiting" }
  | { status: "found"; username: string; email: string }
  | { status: "failed"; error: string };

export const checkPlexLookup = createServerFn({ method: "POST" })
  .validator((data: { pinId: number; code: string; clientId: string }) => data)
  .handler(async ({ data }): Promise<PlexLookupResult> => {
    if (!(await allowed("plex-pin-check", CHECK_MAX_PER_IP))) {
      return { status: "failed", error: "Prea multe încercări. Reîncearcă mai târziu." };
    }
    if (!Number.isSafeInteger(data.pinId)) return { status: "failed", error: "Cerere invalidă." };

    const { readPlexPinProfile } = await import("./plex-pin.server");
    const profile = await readPlexPinProfile(data.pinId, data.code, data.clientId);
    if (!profile) return { status: "waiting" };

    // Aceeași condiție ca la înregistrare: contul trebuie să aibă acces la
    // bibliotecă, altfel completarea ar duce la o cerere respinsă.
    const { matchPlexAccount, PLEX_UNAVAILABLE_ERROR } = await import("./plex-users.server");
    const match = await matchPlexAccount(profile.username, profile.email);
    if (match === "unavailable") return { status: "failed", error: PLEX_UNAVAILABLE_ERROR };
    if (!match) {
      return {
        status: "failed",
        error: `Contul Plex „${profile.username}” nu are acces la această bibliotecă.`,
      };
    }
    // Username-urile cu „@” sunt refuzate (vezi validateNewAccount).
    return {
      status: "found",
      username: profile.username.split("@")[0],
      email: profile.email,
    };
  });
