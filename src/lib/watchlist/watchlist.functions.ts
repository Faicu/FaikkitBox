import { createServerFn } from "@tanstack/react-start";
import type { DiscoverTitle } from "../tmdb/tmdb.discover.functions";
import type { WatchState } from "./state";

export interface WishlistWanter {
  id: string;
  name: string;
  state: WatchState;
  episodesSeen: number;
  // ISO; null dacă Plex n-o mai are în activitate.
  addedAt: string | null;
}

export interface WishlistItem extends DiscoverTitle {
  // ID-ul Plex — `id` (TMDB) e 0 dacă titlul n-are corespondent.
  key: string;
  owned: boolean;
  episodeCount: number | null;
  wanters: WishlistWanter[];
}

export interface WishlistResult {
  items: WishlistItem[];
  // Null = nicio listă citită încă.
  syncedAt: string | null;
  privateLists: number;
}

export const getWishlist = createServerFn({ method: "GET" }).handler(
  async (): Promise<WishlistResult> => {
    const { requireAdmin } = await import("../auth/admin.server");
    await requireAdmin();
    const { readWishlist } = await import("./read");
    const result = readWishlist();
    if (!result.syncedAt) {
      const { pokeWatcher } = await import("../watcher/poke");
      pokeWatcher("watchlist");
    }
    return result;
  },
);
