// O măsurătoare pentru istoricul de upload (qbit-upload-history.server.ts).

import { qbitGet, resetQbitCookie } from "../qbit-client";
import { qbitConfiguredCreds } from "../qbit-config";
import { recordUploadSample } from "./qbit-upload-history.server";

export async function sampleQbitUpload(): Promise<void> {
  const creds = qbitConfiguredCreds();
  if (!creds) return;
  try {
    const res = await qbitGet(creds.url, "/api/v2/sync/maindata", creds.user, creds.pass);
    if (!res.ok) throw new Error(`qBittorrent: HTTP ${res.status}`);
    const main = (await res.json()) as { server_state?: { alltime_ul?: number } };
    const total = Number(main.server_state?.alltime_ul);
    // Fără cifră, un 0 notat ar șterge tot istoricul.
    if (!(total > 0)) return;
    recordUploadSample(total);
  } catch (e) {
    resetQbitCookie();
    throw e;
  }
}
