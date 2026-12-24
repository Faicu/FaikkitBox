import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { checkPlexLookup, startPlexLookup } from "@/lib/auth/plex-pin.functions";

const POLL_MS = 2500;
const GIVE_UP_MS = 5 * 60_000;

type Pin = { pinId: number; code: string; clientId: string; authUrl: string };

export function PlexAutofillButton({
  onFound,
}: {
  onFound: (account: { username: string; email: string }) => void;
}) {
  const start = useServerFn(startPlexLookup);
  const check = useServerFn(checkPlexLookup);
  const [starting, setStarting] = useState(false);
  const [pin, setPin] = useState<Pin | null>(null);
  const [popup, setPopup] = useState<Window | null>(null);

  useEffect(() => {
    if (!pin) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + GIVE_UP_MS;

    const finish = () => {
      popup?.close();
      setPin(null);
    };

    const poll = async () => {
      try {
        const res = await check({
          data: { pinId: pin.pinId, code: pin.code, clientId: pin.clientId },
        });
        if (stopped) return;
        if (res.status === "found") {
          onFound(res);
          toast.success("Am completat datele din contul Plex.");
          return finish();
        }
        if (res.status === "failed") {
          toast.error(res.error);
          return finish();
        }
      } catch {
        // O verificare ratată (rețea, plex.tv) nu oprește așteptarea.
      }
      if (stopped) return;
      if (Date.now() > deadline) {
        toast.error("Autentificarea Plex a expirat. Încearcă din nou.");
        return finish();
      }
      timer = setTimeout(poll, POLL_MS);
    };

    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pin, popup, check, onFound]);

  async function open() {
    // Fereastra se deschide în același gest cu apăsarea, altfel browserul o
    // blochează; adresa o primește după ce vine PIN-ul.
    const win = window.open("", "_blank");
    if (win) win.opener = null;
    setStarting(true);
    try {
      const res = await start();
      if (!res.ok) {
        win?.close();
        toast.error(res.error);
        return;
      }
      if (win) win.location.href = res.pin.authUrl;
      setPopup(win);
      setPin(res.pin);
    } catch {
      win?.close();
      toast.error("Nu am putut contacta Plex. Completează câmpurile manual.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={open}
        disabled={starting || pin !== null}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-muted/40 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted/60 disabled:opacity-50"
      >
        {(starting || pin) && <Loader2 className="h-4 w-4 animate-spin" />}
        {pin ? "Aștept autentificarea în Plex..." : "Completează din Plex"}
      </button>
      {pin ? (
        <p className="text-center text-[11px] text-muted-foreground">
          Nu s-a deschis Plex?{" "}
          <a
            href={pin.authUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary hover:underline"
          >
            Deschide-l de aici
          </a>
          {" · "}
          <button
            type="button"
            onClick={() => {
              popup?.close();
              setPin(null);
            }}
            className="hover:underline"
          >
            Renunță
          </button>
        </p>
      ) : (
        <p className="text-center text-[11px] text-muted-foreground">
          Te autentifici pe plex.tv, iar username-ul și email-ul se completează singure. Parola de
          Plex nu ajunge la noi.
        </p>
      )}
    </div>
  );
}
