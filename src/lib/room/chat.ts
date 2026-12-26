export interface ChatMessage {
  key: string;
  id: number;
  /** Null for an admin who has no team in the game. */
  participant_id: string | null;
  body: string;
  created_at?: string;
}
export interface SaleNote {
  key: string;
  player: string;
  sold_to: string | null;
  sold_lakh: number | null;
  created_at?: string;
}
export type FeedItem = ChatMessage | SaleNote;

export const isMessage = (x: FeedItem): x is ChatMessage => "body" in x;

/** Adds a live message to the end. The same message can arrive twice (live, and as our own reply). */
export function addMessage(feed: FeedItem[], m: Omit<ChatMessage, "key">): FeedItem[] {
  const key = `m${m.id}`;
  return feed.some((x) => x.key === key) ? feed : [...feed, { key, id: m.id, participant_id: m.participant_id, body: m.body, created_at: m.created_at }];
}

export function lastId(feed: FeedItem[]): number {
  return feed.reduce((max, x) => (isMessage(x) ? Math.max(max, x.id) : max), 0);
}

export interface TeamChat {
  with_id: string;
  last_at: string;
  unread: number;
}
/** Teams you can write to: the latest chats first, then the rest by name. */
export function chatOrder<T extends { participant_id: string; franchise_code: string }>(teams: T[], chats: TeamChat[]): T[] {
  const at = (t: T) => chats.find((c) => c.with_id === t.participant_id)?.last_at ?? "";
  return [...teams].sort((a, b) => at(b).localeCompare(at(a)) || a.franchise_code.localeCompare(b.franchise_code));
}

/** Messages from other people that arrived after the last one this player has read. */
export function unread(feed: FeedItem[], readUpTo: number, myId: string | null): number {
  return feed.filter((x) => isMessage(x) && x.id > readUpTo && x.participant_id !== myId).length;
}
