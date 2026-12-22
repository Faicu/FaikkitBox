// Singurul loc unde se citesc adresa și credențialele qBittorrent din mediu.
// Separat de qbit-client.ts, ca testele care înlocuiesc clientul să păstreze
// configurația reală.

import { stripSlash } from "./services/shared";

const DEFAULT_QBIT_URL = "http://192.168.1.192:25556";

export interface QbitCreds {
  url: string;
  user: string;
  pass: string;
}

// Cu adresa de rezervă dacă QBIT_URL lipsește. Apelantul decide ce face fără
// user sau parolă.
export function qbitEnv(): { url: string; user: string | undefined; pass: string | undefined } {
  return {
    url: stripSlash(process.env.QBIT_URL ?? DEFAULT_QBIT_URL),
    user: process.env.QBIT_USERNAME,
    pass: process.env.QBIT_PASSWORD,
  };
}

// Pentru afișare și acțiuni din interfață: fără rezervă — null dacă lipsește
// oricare dintre QBIT_URL, QBIT_USERNAME, QBIT_PASSWORD.
export function qbitConfiguredCreds(): QbitCreds | null {
  const { url, user, pass } = qbitEnv();
  if (!process.env.QBIT_URL || !user || !pass) return null;
  return { url, user, pass };
}
