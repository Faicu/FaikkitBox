// Citiri din Plex pentru Wishlist: community.plex.tv (GraphQL, listele și
// istoricul prietenilor) și discover.provider.plex.tv (metadate). Server-only.

import { fetchJson } from "../services/shared";

function headers(): Record<string, string> {
  const token = process.env.PLEX_TOKEN;
  if (!token) throw new Error("PLEX_TOKEN nu este configurat");
  return {
    "X-Plex-Token": token,
    "X-Plex-Client-Identifier": "faikkitbox-server",
    "X-Plex-Product": "FaikkitBox",
    Accept: "application/json",
  };
}

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await fetchJson<{ data?: T; errors?: Array<{ message: string }> }>(
    "https://community.plex.tv/api",
    {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    },
    15000,
  );
  if (res.errors?.length || !res.data) throw new Error(res.errors?.[0]?.message ?? "fără date");
  return res.data;
}

interface Page<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const MAX_PAGES = 200;

async function allPages<T>(field: string, selection: string, uuid: string): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const data: { user: Record<string, Page<T>> } = await gql(
      `query($u:ID!,$a:String){user(id:$u){${field}(first:100,after:$a){nodes{${selection}}pageInfo{hasNextPage endCursor}}}}`,
      { u: uuid, a: after },
    );
    const page = data.user[field];
    out.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
  throw new Error(`${field}: prea multe pagini`);
}

export interface PlexPerson {
  uuid: string;
  username: string;
  name: string;
  isOwner: boolean;
}

// Proprietarul nu apare în lista de prieteni — se ia separat.
export async function fetchPeople(): Promise<PlexPerson[]> {
  const me = await fetchJson<{ uuid: string; username: string; friendlyName?: string }>(
    "https://plex.tv/api/v2/user",
    { headers: headers() },
    10000,
  );
  const data = await gql<{
    allFriendsV2: Array<{ user: { id: string; username: string; displayName: string | null } }>;
  }>(`{allFriendsV2{user{id username displayName}}}`);
  return [
    { uuid: me.uuid, username: me.username, name: me.username, isOwner: true },
    ...data.allFriendsV2.map(({ user }) => ({
      uuid: user.id,
      username: user.username,
      name: user.displayName?.trim() || user.username,
      isOwner: false,
    })),
  ];
}

export interface PlexWatchlistNode {
  id: string;
  title: string;
  type: string;
  year: number | null;
}

export const fetchWatchlist = (uuid: string) =>
  allPages<PlexWatchlistNode>("watchlist", "... on MetadataItem { id title type year }", uuid);

export interface PlexWatchNode {
  metadataItem: {
    id: string;
    type: string;
    index: number | null;
    parent: { index: number | null } | null;
    grandparent: { id: string } | null;
  } | null;
}

export const fetchWatchHistory = (uuid: string) =>
  allPages<PlexWatchNode>(
    "watchHistory",
    "... on ActivityWatchHistory { metadataItem { id type index parent { index } grandparent { id } } }",
    uuid,
  );

// Data adăugării există doar în fluxul de activitate, paginat până la capăt.
export async function fetchAddedDates(): Promise<
  Array<{ username: string; itemId: string; date: string }>
> {
  interface Activity {
    date?: string;
    userV2?: { username: string };
    metadataItem?: { id: string };
  }
  const out: Array<{ username: string; itemId: string; date: string }> = [];
  let after: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const data: { activityFeed: Page<Activity> } = await gql(
      `query($a:String){activityFeed(first:100,after:$a,types:[WATCHLIST]){nodes{... on ActivityWatchlist{date userV2{username} metadataItem{id}}}pageInfo{hasNextPage endCursor}}}`,
      { a: after },
    );
    const { nodes, pageInfo } = data.activityFeed;
    for (const n of nodes) {
      if (n.date && n.userV2 && n.metadataItem) {
        out.push({ username: n.userV2.username, itemId: n.metadataItem.id, date: n.date });
      }
    }
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  return out;
}

export async function fetchDiscoverMeta(itemId: string) {
  const json = await fetchJson<{
    MediaContainer?: {
      Metadata?: Array<{ leafCount?: number; Guid?: Array<{ id: string }> }>;
    };
  }>(
    `https://discover.provider.plex.tv/library/metadata/${encodeURIComponent(itemId)}?includeGuids=1`,
    { headers: headers() },
    10000,
  );
  const meta = json.MediaContainer?.Metadata?.[0];
  if (!meta) throw new Error("fără metadate");
  const guid = (prefix: string) =>
    meta.Guid?.find((g) => g.id.startsWith(prefix))?.id.slice(prefix.length) ?? null;
  return {
    tmdbId: Number(guid("tmdb://")) || null,
    imdbId: guid("imdb://"),
    episodeCount: meta.leafCount ?? null,
  };
}
