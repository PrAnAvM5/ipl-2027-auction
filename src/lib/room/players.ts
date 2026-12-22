export interface ListedPlayer {
  id: number;
  name: string;
  role: string;
  ipl_team: string;
  is_overseas: boolean;
  is_capped: boolean;
  base_lakh: number;
  status: "upcoming" | "live" | "sold" | "unsold" | "marquee";
  set: string | null;
  owner_id: string | null;
  price_lakh: number | null;
  via: string | null;
}

export const STATUS_FILTERS = { all: "All", left: "Still to come", sold: "Sold", unsold: "Unsold" } as const;
export type StatusFilter = keyof typeof STATUS_FILTERS;

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Search matches every word anywhere in the name, so "singh rin" finds Rinku Singh. */
export function filterPlayers(all: ListedPlayer[], f: { text: string; role: string; status: StatusFilter }): ListedPlayer[] {
  const words = plain(f.text).split(/\s+/).filter(Boolean);
  return all.filter(
    (p) =>
      words.every((w) => plain(p.name).includes(w)) &&
      (f.role === "" || p.role === f.role) &&
      (f.status === "all" ||
        (f.status === "left" ? p.status === "upcoming" || p.status === "live" : p.status === f.status)),
  );
}

const VIA: Record<string, string> = {
  retained: "Retained", marquee: "Marquee set", auction: "", rtm: "RTM", trade: "Traded", replacement: "Replacement", admin: "Added by admin",
};
/** How a team got a player; empty for a normal auction buy. */
export const acquired = (via: string | null) => (via ? VIA[via] ?? "" : "");
