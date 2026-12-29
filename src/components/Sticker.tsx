import type { ReactNode } from "react";
import { franchise } from "@/lib/franchises";
import { textOn } from "@/lib/room/state";
import { lookOf, splitName } from "@/lib/sticker";
import styles from "./sticker.module.css";

const INK = "#14163a";

interface Who { name: string; role?: string | null; code?: string | null }

/** A drawn player: his team's shirt, and a helmet, headband or cap for what he does. `cut` leaves out the background. */
export function Face({ name, role, code, cut }: Who & { cut?: boolean }) {
  const l = lookOf(name, role, code);
  return (
    <svg className={styles.face} viewBox="0 0 100 110" preserveAspectRatio="xMidYMin slice" style={cut ? undefined : { background: l.backdrop }} aria-hidden="true">
      {!cut && <path d="M50 60-20 10 5-20ZM50 60 40-30H68ZM50 60 110 0l15 40ZM50 60H-20V90Z" fill="#fff" opacity="0.28" />}
      <path d="M6 112C8 88 26 82 40 79H60c14 3 32 9 34 33Z" fill={l.shirt} />
      <path d="M60 79c14 3 32 9 34 33H70C72 98 68 86 60 79Z" fill={INK} opacity="0.22" />
      <path d="m40 79 10 11 10-11-2-9H42Z" fill={l.shade} />
      <path d="M27 38C27 18 73 18 73 38l-1 14C70 68 60 75 50 75S30 68 28 52Z" fill={l.skin} />
      {l.beard && l.head !== "helmet" && <path d="M28 50C30 70 40 76 50 76S70 70 72 50C66 60 60 60 50 60S34 60 28 50Z" fill={l.hair} />}
      <path d="M40 47h5M56 47h5" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      {l.head === "helmet" && (
        <>
          <path d="M22 40C20 16 36 10 50 10c16 0 30 8 28 30l0 12H70V38H22Z" fill={l.cap} />
          <path d="M18 40H60" stroke={l.cap} strokeWidth="6" strokeLinecap="round" />
          <path d="M24 48H70M24 56H68M40 44V62M56 44V62" stroke={INK} strokeWidth="2" fill="none" />
        </>
      )}
      {l.head === "band" && (
        <>
          <path d="M24 34C24 16 38 10 50 10c14 0 26 8 26 24C62 28 38 28 24 34Z" fill={l.hair} />
          <path d="M24 33C38 27 62 27 76 33v6C62 33 38 33 24 39Z" fill={l.cap} />
        </>
      )}
      {(l.head === "keeper" || l.head === "cap") && <path d="M22 38C20 18 36 10 50 10c16 0 30 8 28 28C62 30 38 30 22 38Z" fill={l.cap} />}
      {l.head === "keeper" && <path d="M14 41C28 30 62 30 80 39 60 36 36 36 14 41Z" fill={INK} />}
      {l.head === "cap" && <path d="M20 40C36 31 70 31 90 42 70 37 40 37 20 40Z" fill={l.cap} stroke={INK} strokeOpacity="0.25" />}
    </svg>
  );
}

/** A player's real life: his face in his IPL team's shirt, that team's name, and whether he is from overseas. Who has him in the game never goes here. */
export function Photo({ name, role, code, overseas }: Who & { overseas?: boolean }) {
  const c = code ? franchise(code)?.colour ?? "#8b93b8" : null;
  return (
    <>
      <div className={styles.photo}>
        <Face name={name} role={role} code={code} />
        {c && <span className={styles.ipl} style={{ background: c, color: textOn(c) }} title="IPL team">{code}</span>}
      </div>
      {overseas && <em className={styles.os} title="Overseas">OS</em>}
    </>
  );
}

const HOW: Record<string, string> = {
  Retained: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z",
  Marquee: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z",
  Auction: "m13 4 7 7-3 3-7-7zM11.5 9.5 4 17l3 3 7.5-7.5",
  RTM: "M9 7 4 12l5 5M4 12h11a5 5 0 0 1 5 5v2",
  Traded: "M4 8h14l-4-4M20 16H6l4 4",
  Replacement: "M12 5v14M5 12h14",
};
/** How a team got a player: a small picture and the word, because a picture alone has to be learnt first. */
export function How({ way }: { way: string }) {
  return <span className={styles.how}>{HOW[way] && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={HOW[way]} /></svg>}{way}</span>;
}

/** One player on a white sticker: his photo, whole name, then whatever the page wants to say about him. */
export function Sticker({ name, role, code, overseas, lines = [], foot, strip, tone = "plain" }: Who & { overseas?: boolean; lines?: ReactNode[]; foot?: ReactNode; /** The colour of the team that has him in the game. */ strip?: string; tone?: "plain" | "ink" | "now" }) {
  const { first, last } = splitName(name);
  return (
    <div className={styles.sticker} style={{ rotate: `${lookOf(name).tilt}deg` }} data-tone={tone}>
      <Photo name={name} role={role} code={code} overseas={overseas} />
      <b title={name}>{first && <span>{first} </span>}{last}</b>
      {lines.filter(Boolean).map((t, i) => <small key={i}>{t}</small>)}
      {foot && <div className={styles.foot} style={strip ? { background: strip, color: textOn(strip) } : undefined}>{foot}</div>}
    </div>
  );
}

/** A team as a round badge, with a green dot when that team is online. */
export function Badge({ code, size = 40, online }: { code: string; size?: number; online?: boolean }) {
  const c = franchise(code)?.colour ?? "#8b93b8";
  return <span className={styles.badge} style={{ width: size, height: size, background: c, color: textOn(c), fontSize: size * (code.length > 3 ? 0.27 : 0.32) }}>{code}{online && <i title="Online now" data-online="true" />}</span>;
}

/** A squad as a row of boxes: Indian players, overseas players, and the one you are bidding for. */
export function Slots({ count, overseas, max, extra }: { count: number; overseas: number; max: number; extra?: boolean }) {
  return (
    <span className={styles.slots} style={{ gridTemplateColumns: `repeat(${max}, minmax(0, 1fr))` }} aria-hidden="true">
      {Array.from({ length: max }, (_, i) => <i key={i} data-kind={i < count - overseas ? "indian" : i < count ? "overseas" : i === count && extra ? "next" : undefined} />)}
    </span>
  );
}
