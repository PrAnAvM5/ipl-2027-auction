import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => {
  g = await Game.create();
});
afterEach(async () => {
  await g.close();
});

const bid = (team: Parameters<Game["as"]>[0], lot: number, lakh: number) =>
  g.as(team, `select place_bid($1, $2)`, [lot, lakh]);
const bidErr = (team: Parameters<Game["as"]>[0], lot: number, lakh: number) =>
  g.err(team, `select place_bid($1, $2)`, [lot, lakh]);

describe("bidding", () => {
  it("opens at the base price and enforces increments", async () => {
    const lot = await g.startLotFor("Ben Stokes"); // capped, base 2 Cr
    expect(await bidErr("DC", lot, 150)).toBe("bid_too_low");
    await bid("DC", lot, 200);
    expect(await bidErr("GT", lot, 220)).toBe("bid_too_low"); // next is 2.25 Cr
    await bid("GT", lot, 250);
    expect(await bidErr("GT", lot, 300)).toBe("already_leading");
    const l = await g.lot(lot);
    expect(l.current_lakh).toBe(250);
    expect(l.leader_id).toBe(g.pid("GT"));
  });

  it("raises by 0.1 Cr below 1 Cr, 0.25 Cr from 1 Cr and 0.5 Cr from 4 Cr", async () => {
    const lot = await g.startLotFor("Siddharth Joon"); // base 0.3 Cr
    await bid("DC", lot, 30);
    // [price now, one lakh short of the next bid, the next bid]
    for (const [now, next] of [[30, 40], [90, 100], [100, 125], [375, 400], [400, 450], [1000, 1050]]) {
      const l = await g.lot(lot);
      const [team, other] = l.leader_id === g.pid("DC") ? (["GT", "DC"] as const) : (["DC", "GT"] as const);
      if (l.current_lakh < now) await bid(team, lot, now); // jump to the price under test
      const up = l.current_lakh < now ? other : team;
      expect(await bidErr(up, lot, next - 1), `${now} -> ${next - 1}`).toBe("bid_too_low");
      await bid(up, lot, next);
    }
  });

  it("lets a typed bid land between steps", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await bid("GT", lot, 610); // 6.1 Cr
    expect(await bidErr("DC", lot, 659)).toBe("bid_too_low");
    await bid("DC", lot, 660);
  });

  it("lets exactly one of two simultaneous bids win", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    const results = await Promise.allSettled([bid("DC", lot, 200), bid("GT", lot, 200), bid("KKR", lot, 200)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const losers = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    for (const r of losers) expect(r.reason.message).toBe("bid_too_low");
  });

  it("resets the timer on each bid and rejects bids after time is up", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.q(`update lots set deadline = clock_timestamp() + interval '2 seconds' where id = $1`, [lot]);
    await bid("DC", lot, 200);
    const l = await g.lot(lot);
    const left = (new Date(l.deadline).getTime() - Date.now()) / 1000;
    expect(left).toBeGreaterThan(25); // reset to the 30 s timer
    await g.expire(lot);
    expect(await bidErr("GT", lot, 250)).toBe("time_up");
  });

  it("sells to the leader when the timer runs out and charges the purse", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await bid("GT", lot, 450);
    await g.expire(lot);
    await g.as("KKR", `select tick($1)`, [lot]); // any participant may advance an expired lot
    const l = await g.lot(lot);
    expect(l.status).toBe("sold");
    expect(l.sold_to).toBe(g.pid("GT"));
    expect(await g.purse("GT")).toBe(12000 - 450);
    const [o] = await g.q(`select * from ownerships where player_id = $1 and valid_to is null`, [l.player_id]);
    expect(o.participant_id).toBe(g.pid("GT"));
  });

  it("tick does nothing before the deadline", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.as("KKR", `select tick($1)`, [lot]);
    expect((await g.lot(lot)).status).toBe("live");
  });

  it("marks a lot unsold when nobody bids", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.as("CSK", `select host_hammer()`);
    expect((await g.lot(lot)).status).toBe("unsold");
  });
});

describe("squad limits", () => {
  it("blocks overseas bids once a team has 8 overseas players", async () => {
    const overseas = await g.q(
      `select id from auction_pool where game_id = 1 and is_overseas and name <> 'Ben Stokes' order by id limit 8`,
    );
    for (const p of overseas) {
      await g.as("CSK", `select admin_assign_player($1, $2, 0)`, [p.id, g.pid("PBKS")]);
    }
    const lot = await g.startLotFor("Ben Stokes");
    expect(await bidErr("PBKS", lot, 200)).toBe("overseas_full");
    await g.as("CSK", `select host_hammer()`);
    const lot2 = await g.startLotFor("Siddharth Joon");
    await bid("PBKS", lot2, 30); // Indian players are still fine
  });

  it("blocks all bids once a team has 25 players", async () => {
    const players = await g.q(`select id from auction_pool where game_id = 1 and not is_overseas and name <> 'Siddharth Joon' order by id limit 25`);
    for (const p of players) await g.as("CSK", `select admin_assign_player($1, $2, 0)`, [p.id, g.pid("RR")]);
    const lot = await g.startLotFor("Siddharth Joon");
    expect(await bidErr("RR", lot, 30)).toBe("squad_full");
  });

  it("lets a team spend its whole purse before it has 18 players", async () => {
    await g.as("CSK", `select admin_adjust_purse($1, -11000, 'test')`, [g.pid("GT")]); // 10 Cr left, 0 players
    const [ss] = await g.q(`select max_bid_lakh from squad_summary where participant_id = $1`, [g.pid("GT")]);
    expect(ss.max_bid_lakh).toBe(1000);
    const lot = await g.startLotFor("Ben Stokes");
    expect(await bidErr("GT", lot, 1001)).toBe("insufficient_purse");
    await bid("GT", lot, 1000);
    await g.as("CSK", `select host_hammer()`);
    expect(await g.purse("GT")).toBe(0);
    const next = await g.startLotFor("Siddharth Joon");
    expect(await bidErr("GT", next, 30)).toBe("insufficient_purse"); // nothing left
  });

  it("never lets a team with 18+ players bid more than the money it has", async () => {
    const players = await g.q(`select id from auction_pool where game_id = 1 and not is_overseas order by id limit 18`);
    for (const p of players) await g.as("CSK", `select admin_assign_player($1, $2, 0)`, [p.id, g.pid("SRH")]);
    await g.as("CSK", `select admin_adjust_purse($1, -11500, 'test')`, [g.pid("SRH")]); // 5 Cr left
    const lot = await g.startLotFor("Ben Stokes");
    expect(await bidErr("SRH", lot, 501)).toBe("insufficient_purse");
    await bid("SRH", lot, 500); // exactly everything it has
    await bid("DC", lot, 550);
    expect(await bidErr("SRH", lot, 600)).toBe("insufficient_purse"); // price has passed its purse
    expect((await g.lot(lot)).leader_id).toBe(g.pid("DC"));
  });
});

describe("host controls", () => {
  it("pauses and resumes with the remaining time", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.as("CSK", `select host_pause()`);
    expect(await bidErr("DC", lot, 200)).toBe("lot_not_open");
    const paused = await g.lot(lot);
    expect(paused.paused_remaining_ms).toBeGreaterThan(25_000);
    await g.as("CSK", `select host_resume()`);
    const l = await g.lot(lot);
    expect(l.status).toBe("live");
    await bid("DC", lot, 200);
  });

  it("only accepts 10, 20, 30 or 60 second timers", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    expect(await g.err("CSK", `select host_set_timer(15)`)).toBe("invalid_timer");
    await g.as("CSK", `select host_set_timer(10)`);
    const l = await g.lot(lot);
    expect(l.timer_seconds).toBe(10);
    const left = (new Date(l.deadline).getTime() - Date.now()) / 1000;
    expect(left).toBeLessThanOrEqual(10);
    const [st] = await g.q(`select default_timer_seconds from auction_state where game_id = 1`);
    expect(st.default_timer_seconds).toBe(10);
  });

  it("keeps host actions for the admin only", async () => {
    await g.startLotFor("Ben Stokes");
    for (const fn of ["host_pause()", "host_hammer()", "admin_undo_last()", "host_set_timer(20)"]) {
      expect(await g.err("DC", `select ${fn}`)).toBe("admin_only");
    }
  });

  it("allows only one lot on the block at a time", async () => {
    await g.startLotFor("Ben Stokes");
    await expect(g.startLotFor("Siddharth Joon")).rejects.toThrow("lot_in_progress");
  });
});

describe("RTM", () => {
  async function setupRtm() {
    await g.as("CSK", `select admin_set_rtm_cards($1, 1)`, [g.pid("MI")]);
    const lot = await g.startLotFor("Suryakumar Yadav"); // marquee, real IPL team: MI
    await bid("RR", lot, 200);
    await bid("DC", lot, 500);
    await g.as("CSK", `select host_hammer()`);
    return lot;
  }

  it("offers RTM to the player's IPL franchise after the hammer", async () => {
    const lot = await setupRtm();
    const l = await g.lot(lot);
    expect(l.status).toBe("rtm_offer");
    expect(l.rtm_holder_id).toBe(g.pid("MI"));
  });

  it("claim, raise, match: holder gets the player at the raised price", async () => {
    const lot = await setupRtm();
    expect(await g.err("RR", `select rtm_respond(true)`)).toBe("not_rtm_holder");
    await g.as("MI", `select rtm_respond(true)`);
    await g.as("DC", `select rtm_raise(700)`);
    await g.as("MI", `select rtm_decide(true)`);
    const l = await g.lot(lot);
    expect(l.status).toBe("sold");
    expect(l.sold_to).toBe(g.pid("MI"));
    expect(l.sold_via).toBe("rtm");
    expect(await g.purse("MI")).toBe(12000 - 700);
    expect(await g.purse("DC")).toBe(12000);
    const [mi] = await g.q(`select rtm_cards from participants where id = $1`, [g.pid("MI")]);
    expect(mi.rtm_cards).toBe(0);
  });

  it("holder passes after the raise: buyer pays the raised price", async () => {
    const lot = await setupRtm();
    await g.as("MI", `select rtm_respond(true)`);
    await g.as("DC", `select rtm_raise(650)`);
    await g.as("MI", `select rtm_decide(false)`);
    const l = await g.lot(lot);
    expect(l.sold_to).toBe(g.pid("DC"));
    expect(await g.purse("DC")).toBe(12000 - 650);
  });

  it("declined or lapsed RTM sells to the highest bidder", async () => {
    const lot = await setupRtm();
    await g.expire(lot);
    await g.as("KKR", `select tick($1)`, [lot]);
    const l = await g.lot(lot);
    expect(l.status).toBe("sold");
    expect(l.sold_to).toBe(g.pid("DC"));
    expect(l.sold_lakh).toBe(500);
  });

  it("gives the buyer the player at once if the holder cannot afford the raise", async () => {
    const lot = await setupRtm(); // DC leads at 5 Cr, MI holds RTM
    await g.as("MI", `select rtm_respond(true)`);
    // The rulebook example: MI has 7 Cr left, so it cannot match 8 Cr.
    await g.as("CSK", `select admin_adjust_purse($1, $2, 'test')`, [g.pid("MI"), 700 - 12000]);
    await g.as("DC", `select rtm_raise(800)`);
    const l = await g.lot(lot);
    expect(l.status).toBe("sold");
    expect(l.sold_to).toBe(g.pid("DC"));
    expect(l.sold_lakh).toBe(800);
  });

  it("an admin can cancel it at every step: the buyer pays his last bid and no card is used", async () => {
    const lot = await setupRtm();
    expect(await g.err("RR", `select admin_cancel_rtm()`)).toBe("admin_only");
    const cancelled = async () => {
      await g.as("CSK", `select admin_cancel_rtm()`);
      expect(await g.lot(lot)).toMatchObject({ status: "sold", sold_to: g.pid("DC"), sold_lakh: 500, sold_via: "marquee", paused_from: null });
      expect(await g.purse("DC")).toBe(12000 - 500);
      expect((await g.q(`select rtm_cards from participants where id = $1`, [g.pid("MI")]))[0].rtm_cards).toBe(1);
      await g.as("CSK", `select admin_undo_last()`); // and that can be taken back
      expect(await g.purse("DC")).toBe(12000);
    };
    await cancelled();
    await cancelled(); // while paused, as undo leaves it
    await g.as("CSK", `select host_resume()`);
    await g.as("MI", `select rtm_respond(true)`);
    await cancelled();
    await g.as("CSK", `select host_resume()`);
    await g.as("DC", `select rtm_raise(700)`);
    await cancelled();
  });

  it("goes back to bidding, where every team can bid again", async () => {
    const lot = await setupRtm();
    expect(await g.err("RR", `select place_bid($1, 600)`, [lot])).toBe("lot_not_open");
    await g.as("CSK", `select admin_undo_last()`);
    await g.as("CSK", `select host_resume()`);
    await bid("RR", lot, 600);
    expect(await g.err("CSK", `select admin_cancel_rtm()`)).toBe("no_rtm");
  });

  it("does not use up a card when the holder passes", async () => {
    await setupRtm();
    await g.as("MI", `select rtm_respond(true)`);
    await g.as("DC", `select rtm_raise()`);
    await g.as("MI", `select rtm_decide(false)`);
    const [mi] = await g.q(`select rtm_cards from participants where id = $1`, [g.pid("MI")]);
    expect(mi.rtm_cards).toBe(1);
  });

  it("lets the buyer keep the price: holder takes him at the closing bid", async () => {
    const lot = await setupRtm(); // DC leads at 5 Cr
    await g.as("MI", `select rtm_respond(true)`);
    await g.as("DC", `select rtm_raise()`); // no raise
    await g.as("MI", `select rtm_decide(true)`);
    const l = await g.lot(lot);
    expect(l.sold_to).toBe(g.pid("MI"));
    expect(l.sold_lakh).toBe(500);
    expect(await g.purse("MI")).toBe(12000 - 500);
  });

  it("is offered in the main sets too, and for a player who comes back unsold", async () => {
    await g.as("CSK", `select admin_set_rtm_cards($1, 6)`, [g.pid("MI")]);
    const lot = await g.startLotFor("Rohit Sharma"); // MI player, not marquee
    await bid("DC", lot, 200);
    await g.as("CSK", `select host_hammer()`);
    expect(await g.lot(lot)).toMatchObject({ status: "rtm_offer", rtm_holder_id: g.pid("MI") });
    await g.as("MI", `select rtm_respond(false)`);
    expect(await g.lot(lot)).toMatchObject({ status: "sold", sold_to: g.pid("DC"), sold_via: "auction" });

    await g.startLotFor("Tilak Varma");
    await g.as("CSK", `select host_hammer()`); // unsold
    expect(await g.as("CSK", `select admin_add_unsold_set()`)).toBe(1);
    const again = await g.as("CSK", `select host_start_lot()`) as { id: number };
    await bid("DC", again.id, 200);
    await g.as("CSK", `select host_hammer()`);
    await g.as("MI", `select rtm_respond(true)`);
    await g.as("DC", `select rtm_raise()`);
    await g.as("MI", `select rtm_decide(true)`);
    expect(await g.lot(again.id)).toMatchObject({ status: "sold", sold_to: g.pid("MI"), sold_via: "rtm" });
  });

  // capped and uncapped retained -> what RTM may still bring: the owner's own three examples, and the edges.
  it.each([[0, 2, 4, 0], [1, 1, 4, 1], [3, 0, 2, 2], [0, 0, 5, 2], [5, 0, 0, 1], [4, 2, 0, 0]])("with %i capped and %i uncapped retained, takes back at most %i capped or %i uncapped", async (c, u, maxC, maxU) => {
    const own = async (capped: boolean) => (await g.q(`select id from players where ipl_team = 'MI' and is_capped = $1 order by id`, [capped])).map((r) => r.id as number);
    const [capped, uncapped] = [await own(true), await own(false)];
    // Only one kind at a time here: how many of it go through until none is offered any more.
    const take = async (pool: number[]) => {
      await g.q(`update participants set rtm_cards = $2 where id = $1`, [g.pid("MI"), 6 - c - u]);
      await g.q(`delete from ownerships where participant_id = $1`, [g.pid("MI")]);
      for (const id of [...capped.slice(0, c), ...uncapped.slice(0, u)]) await g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via) values ($1, $2, 0, 'retained')`, [id, g.pid("MI")]);
      let n = 0;
      for (const id of pool) {
        const [{ ok }] = await g.q(`select _rtm_room($1, $2) and (select rtm_cards from participants where id = $1) > 0 ok`, [g.pid("MI"), id]);
        if (!ok) break;
        await g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via) values ($1, $2, 0, 'rtm')`, [id, g.pid("MI")]);
        await g.q(`update participants set rtm_cards = rtm_cards - 1 where id = $1`, [g.pid("MI")]);
        n++;
      }
      return n;
    };
    const others = (await g.q(`select id, is_capped from players where ipl_team <> 'MI' order by id`)) as { id: number; is_capped: boolean }[]; // enough of each kind
    expect(await take(others.filter((p) => p.is_capped).slice(0, 7).map((p) => p.id))).toBe(maxC);
    expect(await take(others.filter((p) => !p.is_capped).slice(0, 7).map((p) => p.id))).toBe(maxU);
  });

  it("stops offering a kind that is full, while the other kind still works", async () => {
    // 3 capped retained, like the rulebook's example: 3 cards, at most 2 of them for capped players.
    await g.q(`update auction_state set open_room = null where game_id = 1`);
    const capped = (await g.q(`select id, name from players where ipl_team = 'MI' and is_capped order by id`)) as { id: number; name: string }[];
    const [young] = await g.q(`select name from players where ipl_team = 'MI' and not is_capped order by id limit 1`);
    await g.as("CSK", `select admin_record_retentions($1, $2)`, [g.pid("MI"), capped.slice(0, 3).map((p) => p.id)]);
    const sell = async (name: string) => {
      const lot = await g.startLotFor(name);
      await bid("DC", lot, (await g.lot(lot)).base_lakh);
      await g.as("CSK", `select host_hammer()`);
      const offered = (await g.lot(lot)).status === "rtm_offer";
      if (offered) { await g.as("MI", `select rtm_respond(true)`); await g.as("DC", `select rtm_raise()`); await g.as("MI", `select rtm_decide(true)`); }
      return offered;
    };
    expect([await sell(capped[3].name), await sell(capped[4].name), await sell(capped[5].name), await sell(young.name)]).toEqual([true, true, false, true]);
    expect((await g.q(`select rtm_cards from participants where id = $1`, [g.pid("MI")]))[0].rtm_cards).toBe(0);
  });

  it("is not offered when the franchise has no RTM card", async () => {
    const lot = await g.startLotFor("Suryakumar Yadav");
    await bid("DC", lot, 200);
    await g.as("CSK", `select host_hammer()`);
    expect((await g.lot(lot)).status).toBe("sold");
  });
});

describe("undo", () => {
  it("undoes a bid and restores the previous leader, paused", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await bid("GT", lot, 250);
    await g.as("CSK", `select admin_undo_last()`);
    const l = await g.lot(lot);
    expect(l.current_lakh).toBe(200);
    expect(l.leader_id).toBe(g.pid("DC"));
    expect(l.status).toBe("paused");
    await g.as("CSK", `select host_resume()`);
    await bid("GT", lot, 250);
  });

  it("undoes a sale: refunds the purse and removes the player", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await g.as("CSK", `select host_hammer()`);
    expect(await g.purse("DC")).toBe(11800);
    await g.as("CSK", `select admin_undo_last()`);
    expect(await g.purse("DC")).toBe(12000);
    const l = await g.lot(lot);
    expect(l.status).toBe("paused");
    expect(l.paused_from).toBe("live");
    expect(await g.q(`select 1 from ownerships where player_id = $1 and valid_to is null`, [l.player_id])).toHaveLength(0);
  });

  it("undoes an RTM match and gives the card back", async () => {
    await g.as("CSK", `select admin_set_rtm_cards($1, 1)`, [g.pid("MI")]);
    const lot = await g.startLotFor("Suryakumar Yadav");
    await bid("DC", lot, 300);
    await g.as("CSK", `select host_hammer()`);
    await g.as("MI", `select rtm_respond(true)`);
    await g.as("DC", `select rtm_raise()`);
    await g.as("MI", `select rtm_decide(true)`);
    await g.as("CSK", `select admin_undo_last()`);
    const [mi] = await g.q(`select rtm_cards, purse_lakh from participants where id = $1`, [g.pid("MI")]);
    expect(mi).toEqual({ rtm_cards: 1, purse_lakh: 12000 });
    expect((await g.lot(lot)).paused_from).toBe("rtm_decide");
  });

  it("undoes one step, not two, when both admins tap Undo at once", async () => {
    await g.q(`update participants set is_admin = true where franchise_code = 'MI'`);
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await bid("GT", lot, 250);
    const { undo } = await g.as("CSK", `select room_state()`);
    expect(undo.kind).toBe("bid");
    const errs = await Promise.all((["CSK", "MI"] as const).map((t) => g.err(t, `select admin_undo_last($1)`, [undo.event_id])));
    expect(errs.filter((e) => e === null)).toHaveLength(1);
    expect(errs).toContain("already_changed");
    expect((await g.lot(lot)).leader_id).toBe(g.pid("DC"));
  });

  it("refuses a late Sold tap once the next player is up", async () => {
    const first = await g.startLotFor("Ben Stokes");
    await g.as("CSK", `select host_hammer($1)`, [first]);
    const second = await g.startLotFor("Siddharth Joon");
    expect(await g.err("CSK", `select host_hammer($1)`, [first])).toBe("already_changed");
    expect((await g.lot(second)).status).toBe("live");
  });

  it("can step all the way back to before the lot started", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await g.as("CSK", `select admin_undo_last()`);
    await g.as("CSK", `select admin_undo_last()`);
    expect((await g.lot(lot)).status).toBe("queued");
    expect(await g.err("CSK", `select admin_undo_last()`)).toBe("nothing_to_undo");
  });
});

describe("realtime and chat", () => {
  it("lets a phone say that it is here, in its own game, and nothing else", async () => {
    const send = (extension: string, topic: string) => g.as("GT", `with t as materialized (select set_config('realtime.topic', $1, true) as topic)
      insert into realtime.messages (topic, event, payload, private, extension) select topic, 'x', '{}', true, $2 from t`, [topic, extension]).then(() => "sent", () => "refused");
    expect(await send("presence", "online:1")).toBe("sent");
    expect(await send("broadcast", "online:1")).toBe("refused"); // no made-up bids or messages
    expect(await send("presence", "auction:1")).toBe("refused");
    expect(await send("broadcast", "auction:1")).toBe("refused");
    expect(await send("presence", "online:999")).toBe("refused"); // not his game
  });

  it("broadcasts lot changes, squads and chat on the private auction channel", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await bid("DC", lot, 200);
    await g.as("CSK", `select host_hammer()`);
    await g.as("GT", `select send_chat('well bought')`);
    const msgs = await g.q(`select event, payload, private from realtime.messages where topic = 'auction:1' order by id`);
    const lotMsgs = msgs.filter((m) => m.event === "lot");
    expect(lotMsgs.at(-1).payload.status).toBe("sold");
    expect(lotMsgs.at(-1).payload.server_now).toBeTypeOf("number");
    expect(msgs.some((m) => m.event === "squad" && m.payload.participant_id === g.pid("DC"))).toBe(true);
    const chat = msgs.find((m) => m.event === "chat");
    expect(chat.payload).toMatchObject({ body: "well bought", franchise_code: "GT" });
    expect(msgs.every((m) => m.private)).toBe(true);
  });

  it("rejects empty or very long chat messages", async () => {
    expect(await g.err("GT", `select send_chat('   ')`)).toMatch(/invalid_message/);
    expect(await g.err("GT", `select send_chat($1)`, ["x".repeat(501)])).toMatch(/invalid_message/);
  });
});

describe("access control", () => {
  it("lets only admins use the host controls", async () => {
    await g.startLotFor("Ben Stokes");
    for (const call of ["host_start_lot()", "host_pause()", "host_resume()", "host_set_timer(20)", "host_hammer()", "admin_undo_last()", "admin_build_sets(26)"])
      expect(await g.err("DC", `select ${call}`), call).toBe("admin_only");
  });

  it("blocks direct writes to tables", async () => {
    expect(await g.err("DC", `update participants set purse_lakh = 99999`)).toMatch(/permission denied/);
    expect(await g.err("DC", `insert into bids (lot_id, participant_id, amount_lakh, event_id) values (1, $1, 1, 1)`, [g.pid("DC")])).toMatch(
      /permission denied/,
    );
  });

  it("shows league data to linked participants only, not to any signed-in account", async () => {
    const [u] = await g.q(`insert into auth.users (email) values ('stranger@example.com') returning id`);
    g.users.set("DC", u.id); // DC's calls now come from a login that isn't on the list
    for (const t of ["players", "participants", "lots", "bids", "purse_ledger", "ownerships", "chat_messages", "game_settings"]) {
      expect(await g.as<any[]>("DC", `select 1 from ${t} limit 5`), t).toHaveLength(0);
    }
    expect(await g.as<any[]>("DC", `select participant_id, purse_lakh from squad_summary`)).toHaveLength(0);
    expect(await g.err("DC", `select send_chat('hi')`)).toBe("not_a_participant");
  });

  it("never exposes email addresses, even to other participants", async () => {
    expect(await g.err("DC", `select email from participants`)).toMatch(/permission denied/);
    expect(await g.err("CSK", `select email from participants`)).toMatch(/permission denied/);
  });

  it("lets participants read squads and purses", async () => {
    const rows = await g.as<any[]>("DC", `select * from squad_summary order by franchise_code`);
    expect(rows).toHaveLength(10);
    expect(await g.as<any[]>("DC", `select * from current_squads`)).toHaveLength(0);
  });
});
