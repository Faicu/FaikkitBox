import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useServerFn } from "@tanstack/react-start";
import {
  Download,
  Users,
  Zap,
  HardDrive,
  ShieldCheck,
  ExternalLink,
  Link2,
  Loader2,
  X,
} from "lucide-react";

import type { FilelistTorrent } from "@/lib/filelist.functions";
import { formatBytes } from "@/lib/format";
import {
  getOwnedMovieQualities,
  searchLibraryTitles,
  type LibraryTitleMatch,
} from "@/lib/media/media.functions";
import { detectTorrentQuality } from "@/lib/media/torrent-quality";
import { OwnedMovieWarning } from "./OwnedMovieWarning";
import type { DownloadMediaContext } from "./use-download";

// ---------------------------------------------------------------------------
// Câmpurile confirmării de descărcare — fără propriul Dialog/overlay, ca să
// poată fi randate direct în interiorul unui Dialog deja deschis (pasul
// "Confirmare" din AddMediaWizard), fără să imbrice un al doilea focus-trap.
// Vezi și DownloadConfirmDialog mai jos, pentru folosirea standalone.
// ---------------------------------------------------------------------------

function matchToContext(match: LibraryTitleMatch): DownloadMediaContext {
  return {
    mediaType: match.mediaType,
    imdbId: match.imdbId,
    tmdbId: match.tmdbId,
    title: match.title,
    originalTitle: match.originalTitle,
    literalTitle: match.literalTitle,
    year: match.year,
    posterUrl: match.posterPath,
    tvStatus: match.tvStatus,
  };
}

export function DownloadConfirmFields({
  torrent,
  label,
  onConfirm,
  onCancel,
  allowLinking = true,
  actions,
}: {
  torrent: FilelistTorrent;
  label: string;
  onConfirm: (mediaContext?: DownloadMediaContext) => void;
  onCancel: () => void;
  // Legarea manuală de un titlu din bibliotecă are sens doar când apelantul
  // NU știe deja ce descarcă — cazul căutării manuale Filelist, unde titlul
  // se deduce din IMDb-ul torrentului. Wizard-ul vine cu metadatele TMDB ale
  // titlului ales, le trimite el însuși, și ignora `mediaContext`: blocul
  // apărea, accepta o selecție, arăta confirmarea verde — și n-avea niciun
  // efect. Ascuns acolo, în loc de un control care minte.
  allowLinking?: boolean;
  // Înlocuiește rândul de butoane (Filelist / Anulează / Descarcă) — folosit
  // de wizard pentru întrebarea HDR, care decide ea descărcarea.
  actions?: React.ReactNode;
}) {
  const searchFn = useServerFn(searchLibraryTitles);
  const ownedFn = useServerFn(getOwnedMovieQualities);
  const [owned, setOwned] = useState<string[]>([]);
  const [linkQuery, setLinkQuery] = useState("");
  const [linkResults, setLinkResults] = useState<LibraryTitleMatch[]>([]);
  const [linkSearching, setLinkSearching] = useState(false);
  const [linkedTitle, setLinkedTitle] = useState<LibraryTitleMatch | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Doar la căutarea manuală; wizard-ul are propriile mesaje.
  const manualImdb = allowLinking ? torrent.imdb : null;
  useEffect(() => {
    if (!manualImdb) return;
    let cancelled = false;
    ownedFn({ data: { imdbId: manualImdb } })
      .then((q) => !cancelled && setOwned(q))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // `ownedFn` își schimbă identitatea la fiecare randare.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualImdb]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = linkQuery.trim();
    if (q.length < 2) {
      setLinkResults([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLinkSearching(true);
      try {
        setLinkResults(await searchFn({ data: { query: q } }));
      } finally {
        setLinkSearching(false);
      }
    }, 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [linkQuery, searchFn]);

  return (
    <>
      <div className="space-y-2 text-xs text-muted-foreground">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 break-words font-medium text-foreground">
            {torrent.name}
          </div>
          {/* Cu `actions`, rândul de butoane (unde stă de obicei linkul)
            e înlocuit — linkul trebuie să rămână undeva. */}
          {actions && (
            <a
              href={`https://filelist.io/details.php?id=${torrent.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title="Vezi pe filelist.io"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
          <span className="flex items-center gap-1">
            <HardDrive className="h-3 w-3" /> {formatBytes(torrent.size)}
          </span>
          <span className="flex items-center gap-1 text-emerald-400">
            <Users className="h-3 w-3" /> {torrent.seeders} seederi
          </span>
          <span className="flex items-center gap-1 text-orange-400">
            <Users className="h-3 w-3" /> {torrent.leechers} leecheri
          </span>
          {torrent.freeleech && (
            <span className="flex items-center gap-1 text-yellow-400">
              <Zap className="h-3 w-3" /> Freeleech
            </span>
          )}
          {torrent.internal && (
            <span className="flex items-center gap-1 text-purple-400">
              <ShieldCheck className="h-3 w-3" /> Internal
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 pt-1">
          <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{torrent.categoryName}</span>
          <span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-medium text-blue-400">
            {label}
          </span>
          {torrent.upload_date && (
            <span>{new Date(torrent.upload_date).toLocaleDateString("ro-RO")}</span>
          )}
        </div>
      </div>

      <OwnedMovieWarning owned={owned} quality={detectTorrentQuality(torrent.name)} />

      {allowLinking && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Link2 className="h-3.5 w-3.5" /> Leagă de un titlu existent (opțional)
          </div>
          {linkedTitle ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <span className="truncate">
                {linkedTitle.title}
                {linkedTitle.year ? ` (${linkedTitle.year})` : ""}
              </span>
              <button
                type="button"
                onClick={() => {
                  setLinkedTitle(null);
                  setLinkQuery("");
                }}
                className="shrink-0 text-emerald-300/80 hover:text-emerald-200"
                title="Anulează legarea"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                placeholder="Caută în bibliotecă…"
                className="w-full rounded-xl border border-border bg-background py-1.5 px-3 text-xs outline-none focus:ring-1 focus:ring-primary"
              />
              {linkSearching && (
                <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
              )}
              {linkResults.length > 0 && (
                <div className="absolute z-10 mt-1 max-h-40 w-full overflow-y-auto rounded-xl glass-card shadow-lg">
                  {linkResults.map((m) => (
                    <button
                      key={`${m.mediaType}-${m.mediaId}`}
                      type="button"
                      onClick={() => {
                        setLinkedTitle(m);
                        setLinkResults([]);
                      }}
                      className="block w-full truncate px-3 py-1.5 text-left text-xs hover:bg-muted"
                    >
                      {m.title}
                      {m.year ? ` (${m.year})` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            Fără legare, titlul e dedus automat după IMDb ID-ul torrentului — poate greși pentru
            spinoff-uri/reunion-uri indexate pe Filelist sub ID-ul altei producții din franciză.
          </p>
        </div>
      )}

      {actions ?? (
        <div className="flex gap-2 pt-1">
          <a
            href={`https://filelist.io/details.php?id=${torrent.id}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-center rounded-xl border border-border px-3 py-2 text-sm text-muted-foreground hover:bg-muted transition-colors"
            title="Vezi pe filelist.io"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
          <button
            onClick={onCancel}
            className="flex-1 rounded-xl border border-border py-2 text-sm text-muted-foreground hover:bg-muted transition-colors"
          >
            Anulează
          </button>
          <button
            onClick={() => onConfirm(linkedTitle ? matchToContext(linkedTitle) : undefined)}
            className="flex-1 rounded-xl bg-blue-500/20 border border-blue-500/30 py-2 text-sm font-medium text-blue-400 hover:bg-blue-500/30 transition-colors flex items-center justify-center gap-1.5"
          >
            <Download className="h-4 w-4" /> Descarcă
          </button>
        </div>
      )}
    </>
  );
}

// Folosire standalone (ex. FilelistSection, căutarea manuală admin) — acolo
// nu există niciun alt Dialog deschis, deci un Dialog Radix propriu e sigur.
export function DownloadConfirmDialog({
  torrent,
  label,
  onConfirm,
  onCancel,
}: {
  torrent: FilelistTorrent;
  label: string;
  onConfirm: (mediaContext?: DownloadMediaContext) => void;
  onCancel: () => void;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <DialogPrimitive.Content className="w-full max-w-sm rounded-2xl glass-card p-5 space-y-4 shadow-xl outline-none">
            <DialogPrimitive.Title className="text-sm font-semibold">
              Confirmare descărcare
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              Confirmă descărcarea torrentului {torrent.name}
            </DialogPrimitive.Description>
            <DownloadConfirmFields
              torrent={torrent}
              label={label}
              onConfirm={onConfirm}
              onCancel={onCancel}
            />
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
