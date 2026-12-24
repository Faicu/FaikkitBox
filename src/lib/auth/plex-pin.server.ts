// Autentificare la plex.tv prin PIN, folosită la înregistrare ca omul să-și
// completeze username-ul și email-ul din propriul cont, fără să le caute.
// Token-ul primit e folosit o singură dată (citirea profilului) și nu se
// păstrează; parola de Plex nu ajunge niciodată la noi.

import { fetchJson } from "../services/shared";

const PRODUCT = "FaikkitBox";

function headers(clientId: string): Record<string, string> {
  return {
    Accept: "application/json",
    "X-Plex-Product": PRODUCT,
    "X-Plex-Client-Identifier": clientId,
  };
}

export interface PlexPin {
  pinId: number;
  code: string;
  clientId: string;
  authUrl: string;
}

export async function createPlexPin(): Promise<PlexPin> {
  const clientId = crypto.randomUUID();
  const pin = await fetchJson<{ id: number; code: string }>(
    "https://plex.tv/api/v2/pins?strong=true",
    { method: "POST", headers: headers(clientId) },
  );
  const query = new URLSearchParams({
    clientID: clientId,
    code: pin.code,
    "context[device][product]": PRODUCT,
  });
  return {
    pinId: pin.id,
    code: pin.code,
    clientId,
    authUrl: `https://app.plex.tv/auth#?${query}`,
  };
}

/** Profilul celui care a aprobat PIN-ul, sau null cât timp nu l-a aprobat. */
export async function readPlexPinProfile(
  pinId: number,
  code: string,
  clientId: string,
): Promise<{ id: number; username: string; email: string } | null> {
  const pin = await fetchJson<{ authToken: string | null }>(
    `https://plex.tv/api/v2/pins/${pinId}?${new URLSearchParams({ code })}`,
    { headers: headers(clientId) },
  );
  if (!pin.authToken) return null;
  const user = await fetchJson<{ id: number; username?: string; title?: string; email?: string }>(
    "https://plex.tv/api/v2/user",
    { headers: { ...headers(clientId), "X-Plex-Token": pin.authToken } },
  );
  return {
    id: user.id,
    username: (user.username || user.title || "").trim(),
    email: (user.email || "").trim(),
  };
}
