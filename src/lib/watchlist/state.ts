// Reguli pure pentru Wishlist: cât a văzut cineva dintr-un titlu și potrivirea
// istoricului de pe server cu titlurile din liste.

export type WatchState = "watched" | "partial" | "unseen";

export function watchState(
  mediaType: "movie" | "tv",
  episodes: number,
  episodeCount: number | null,
): WatchState {
  if (episodes === 0) return "unseen";
  if (mediaType === "movie") return "watched";
  // Fără numărul total nu se poate spune că serialul e terminat.
  return episodeCount && episodes >= episodeCount ? "watched" : "partial";
}

// Cheia unui episod; null pentru speciale (sezonul 0), care nu intră în total.
export function episodeKey(season?: number | null, episode?: number | null): string | null {
  return season && season > 0 && episode != null ? `${season}x${episode}` : null;
}

export function normalizeTitle(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export interface KnownItem {
  itemId: string;
  mediaType: "movie" | "tv";
  titles: Array<string | null>;
  year?: number | null;
}

export interface LocalView {
  type: string;
  title: string;
  show?: string;
  season?: number;
  episode?: number;
  ratingKey?: string;
  year?: number;
}

// `guids` = ratingKey → ID Plex global (al serialului, la episoade). Titlurile
// șterse din bibliotecă nu mai au unul — rămâne potrivirea după nume (la filme
// și după an, ca un remake să nu treacă drept văzut).
export function matchLocalViews(
  views: LocalView[],
  items: KnownItem[],
  guids: Map<string, string>,
): Array<{ itemId: string; ep: string }> {
  const byId = new Map(items.map((i) => [i.itemId, i]));
  const byTitle = new Map<string, string>();
  for (const i of items) {
    for (const t of i.titles) if (t) byTitle.set(`${i.mediaType}|${normalizeTitle(t)}`, i.itemId);
  }
  const out: Array<{ itemId: string; ep: string }> = [];
  for (const v of views) {
    const type = v.type === "movie" ? "movie" : v.type === "episode" ? "tv" : null;
    if (!type) continue;
    const ep = type === "movie" ? "" : episodeKey(v.season, v.episode);
    if (ep === null) continue;
    const guid = v.ratingKey ? guids.get(v.ratingKey) : undefined;
    const name = type === "movie" ? v.title : v.show;
    const id = guid ?? (name ? byTitle.get(`${type}|${normalizeTitle(name)}`) : undefined);
    const item = id ? byId.get(id) : undefined;
    if (!item || item.mediaType !== type) continue;
    // La episoade anul e al episodului, nu al premierei serialului.
    if (!guid && type === "movie" && v.year && item.year && Math.abs(v.year - item.year) > 1) {
      continue;
    }
    out.push({ itemId: item.itemId, ep });
  }
  return out;
}
