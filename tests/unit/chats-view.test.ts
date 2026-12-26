import { expect, it } from "vitest";
import { chatOrder } from "../../src/lib/room/chat.ts";
import { parseView } from "../../src/lib/room/view.ts";

it("puts the latest chats first and the other teams after them by name", () => {
  const t = (c: string) => ({ participant_id: c.toLowerCase(), franchise_code: c });
  const chats = [{ with_id: "rr", last_at: "2027-04-02T10:00:00Z", unread: 0 }, { with_id: "kkr", last_at: "2027-04-03T10:00:00Z", unread: 1 }];
  expect(chatOrder([t("SRH"), t("RR"), t("GT"), t("KKR")], chats).map((x) => x.franchise_code)).toEqual(["KKR", "RR", "GT", "SRH"]);
});

it("reads the page and the open form from the address", () => {
  expect(parseView("trades/GT", "auction")).toEqual({ view: "trades", part: "GT" });
  expect(parseView("squad", "auction")).toEqual({ view: "squad", part: "" });
  expect(parseView("nonsense/x", "auction")).toEqual({ view: "auction", part: "" });
  expect(parseView("", "leaderboard")).toEqual({ view: "leaderboard", part: "" });
});
