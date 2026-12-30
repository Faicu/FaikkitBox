import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, CircleDashed, Eye, EyeOff, Film, Star, Tv } from "lucide-react";

import type { DiscoverMediaType } from "@/lib/tmdb/tmdb.discover.functions";
import {
  getWishlist,
  type WishlistItem,
  type WishlistWanter,
} from "@/lib/watchlist/watchlist.functions";
import { SceneViewer } from "./SceneViewer";

const HIDE_KEY = "wishlist-hide-watched";
const MAX_NAMES = 3;

// Tabul „Wishlist” — watchlist-urile Plex ale prietenilor (watchlist/sync.ts).
// Se montează doar la alegerea tabului, deci localStorage e disponibil.
export function WishlistGrid({ media }: { media: DiscoverMediaType | "all" }) {
  const [selected, setSelected] = useState<WishlistItem | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [hideWatched, setHideWatched] = useState(() => localStorage.getItem(HIDE_KEY) === "1");
  const fetchFn = useServerFn(getWishlist);
  const query = useQuery({
    queryKey: ["wishlist"],
    queryFn: () => fetchFn(),
    staleTime: 60_000,
    // Prima citire durează câteva zeci de secunde.
    refetchInterval: (q) => (q.state.data && !q.state.data.syncedAt ? 5000 : false),
  });

  const all = (query.data?.items ?? []).filter((i) => media === "all" || i.mediaType === media);
  const people = new Map<string, { name: string; count: number }>();
  for (const item of all) {
    for (const w of item.wanters) {
      const p = people.get(w.id) ?? { name: w.name, count: 0 };
      p.count++;
      people.set(w.id, p);
    }
  }
  // Persoana aleasă poate să n-aibă nimic pe tipul curent.
  const activePerson = person && people.has(person) ? person : null;
  const ofPerson = activePerson
    ? all.filter((i) => i.wanters.some((w) => w.id === activePerson))
    : all;
  // „Vizionat” = de persoana aleasă, altfel de toți cei care îl vor.
  const isWatched = (item: WishlistItem) =>
    item.wanters
      .filter((w) => !activePerson || w.id === activePerson)
      .every((w) => w.state === "watched");
  const watchedCount = ofPerson.filter(isWatched).length;
  const items = hideWatched ? ofPerson.filter((i) => !isWatched(i)) : ofPerson;

  function toggleHide() {
    localStorage.setItem(HIDE_KEY, hideWatched ? "0" : "1");
    setHideWatched(!hideWatched);
  }

  if (query.isLoading || (query.data && !query.data.syncedAt)) {
    return (
      <div className="space-y-3">
        {query.data && <p className="text-xs text-muted-foreground">Se citesc listele din Plex…</p>}
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] skeleton-sweep rounded-xl" />
          ))}
        </div>
      </div>
    );
  }
  if (query.isError && !query.data) {
    return (
      <div className="rounded-xl glass-card p-6 text-center text-sm text-muted-foreground">
        Nu am putut încărca listele.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {[
          { id: null, name: "Toți", count: all.length },
          ...[...people]
            .map(([id, p]) => ({ id, ...p }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ro")),
        ].map((p) => (
          <button
            key={p.id ?? "all"}
            type="button"
            aria-pressed={activePerson === p.id}
            onClick={() => setPerson(p.id)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors active:scale-95 ${
              activePerson === p.id
                ? "bg-primary text-primary-foreground"
                : "bg-muted/60 text-muted-foreground hover:text-foreground"
            }`}
          >
            {p.name} <span className="opacity-60">{p.count}</span>
          </button>
        ))}
      </div>

      <button
        type="button"
        aria-pressed={hideWatched}
        onClick={toggleHide}
        className={`flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-all active:scale-[0.98] ${
          hideWatched ? "bg-sky-500 text-white" : "bg-muted/60 text-muted-foreground"
        }`}
      >
        {hideWatched ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        {hideWatched
          ? `Vizionate ascunse (${watchedCount})`
          : `Ascunde vizionate (${watchedCount})`}
      </button>

      {items.length === 0 ? (
        <div className="rounded-xl glass-card p-6 text-center text-sm text-muted-foreground">
          {ofPerson.length > 0 ? "Toate titlurile de aici sunt vizionate." : "Nimic în liste."}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 stagger-in">
          {items.map((item) => (
            <WishlistCard key={item.key} item={item} onClick={() => setSelected(item)} />
          ))}
        </div>
      )}

      {!!query.data?.privateLists && (
        <p className="text-[11px] text-muted-foreground">
          {query.data.privateLists === 1
            ? "Un cont are lista privată."
            : `${query.data.privateLists} conturi au lista privată.`}
        </p>
      )}

      {selected && (
        <SceneViewer
          item={selected}
          onClose={() => setSelected(null)}
          extra={
            <div className="space-y-1">
              {selected.wanters.map((w) => (
                <WanterRow key={w.id} wanter={w} total={selected.episodeCount} />
              ))}
            </div>
          }
        />
      )}
    </div>
  );
}

function WishlistCard({ item, onClick }: { item: WishlistItem; onClick: () => void }) {
  const extra = item.wanters.length - MAX_NAMES;
  return (
    <button
      type="button"
      onClick={onClick}
      // Fără corespondent TMDB nu există trailer sau adăugare.
      disabled={!item.id}
      className={`poster-tilt group relative aspect-[2/3] overflow-hidden rounded-xl border-2 bg-muted/40 text-left ${
        item.owned ? "border-emerald-500" : "border-border"
      }`}
    >
      {item.posterUrl ? (
        <img src={item.posterUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          {item.mediaType === "movie" ? (
            <Film className="h-8 w-8 text-muted-foreground/40" />
          ) : (
            <Tv className="h-8 w-8 text-muted-foreground/40" />
          )}
        </div>
      )}
      {item.owned && (
        <div className="absolute inset-x-0 top-0 flex items-center justify-center gap-1.5 bg-emerald-500 py-1.5 text-xs font-extrabold uppercase tracking-wide text-black">
          <Check className="h-4 w-4" strokeWidth={3.5} /> În bibliotecă
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 space-y-1 bg-gradient-to-t from-black via-black/85 to-transparent p-1.5 pt-8">
        <div className="line-clamp-2 text-xs font-semibold leading-tight text-white">
          {item.title}
        </div>
        <div className="flex items-center gap-1.5 text-[10px] text-white/70">
          {item.year && <span>{item.year}</span>}
          {item.imdbRating != null && (
            <span className="flex items-center gap-0.5" title="Rating IMDb">
              <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
              <span className="font-semibold text-white">{item.imdbRating.toFixed(1)}</span>
            </span>
          )}
        </div>
        {item.wanters.slice(0, MAX_NAMES).map((w) => (
          // De la trei rânduri în sus data nu mai încape pe poster; e în fereastră.
          <WanterRow
            key={w.id}
            wanter={w}
            total={item.episodeCount}
            showDate={item.wanters.length < MAX_NAMES}
          />
        ))}
        {extra > 0 && <div className="text-[10px] text-white/70">+{extra} alții</div>}
      </div>
    </button>
  );
}

function formatAdded(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString("ro-RO", {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

// Numele întreg al celui care vrea titlul și, mare, dacă l-a vizionat.
function WanterRow({
  wanter,
  total,
  showDate = true,
}: {
  wanter: WishlistWanter;
  total: number | null;
  showDate?: boolean;
}) {
  const style = {
    watched: "bg-sky-500 text-white",
    partial: "bg-amber-400 text-black",
    unseen: "bg-zinc-700/90 text-white",
  }[wanter.state];
  return (
    <div className={`rounded-lg px-2 py-1 ${style}`}>
      <div className="break-words text-[11px] font-semibold leading-tight">{wanter.name}</div>
      {showDate && wanter.addedAt && (
        <div className="text-[10px] leading-tight opacity-80">
          adăugat {formatAdded(wanter.addedAt)}
        </div>
      )}
      {wanter.state === "watched" && (
        <div className="flex items-center gap-1 text-sm font-extrabold uppercase leading-tight">
          <Eye className="h-4 w-4" strokeWidth={3} /> Vizionat
        </div>
      )}
      {wanter.state === "partial" && (
        <div className="flex items-center gap-1 text-xs font-extrabold uppercase leading-tight">
          <CircleDashed className="h-3.5 w-3.5" strokeWidth={3} />
          {total ? `${wanter.episodesSeen}/${total} ep.` : `${wanter.episodesSeen} ep.`}
        </div>
      )}
    </div>
  );
}
