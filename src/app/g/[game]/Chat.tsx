"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/Sticker";
import { crore } from "@/lib/money";
import { type FeedItem, isMessage } from "@/lib/room/chat";
import { shortTime } from "@/lib/when";
import styles from "./room.module.css";

type Team = { code: string; colour: string } | null;
export interface ChatTab { id: string; label: string; colour?: string; unread: number }

/** All chats in one window over the whole screen, with the live player still visible on top. */
export function ChatWindow({ title, hint, tabs, about, open, live, action, onOpen, onClose, children }: {
  title: string;
  hint: string;
  tabs: ChatTab[];
  /** What the other team has, for a private chat. */
  about?: ReactNode;
  open: string;
  live: ReactNode;
  /** Something to do from here, such as offering a trade. */
  action?: ReactNode;
  onOpen: (id: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={dialog} className={styles.chat} aria-label={title} onCancel={(e) => (e.preventDefault(), onClose())}>
      {live}
      <div className={styles.chatHead}>
        <h2>{title}<small>{hint}</small></h2>
        <div>
          {action}
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </div>
      {tabs.length > 1 && (
        <nav className={styles.chatTabs} aria-label="Chats">
          {tabs.map((t) => (
            <button key={t.id} type="button" aria-pressed={t.id === open} aria-label={t.unread ? `${t.label}, ${t.unread} new` : t.label} onClick={() => onOpen(t.id)}>
              {t.colour ? <Badge code={t.label} size={42} /> : <span>{t.label}</span>}
              {t.unread > 0 && <b>{t.unread > 99 ? "99+" : t.unread}</b>}
            </button>
          ))}
        </nav>
      )}
      {about && <p className={styles.about}>{about}</p>}
      {children}
    </dialog>
  );
}

/** One chat: its messages and the box to write in. */
export function Thread({ feed, myId, canSend, team, onSend }: {
  feed: FeedItem[];
  myId: string | null;
  canSend: boolean;
  team: (id: string | null) => Team;
  onSend: (body: string) => Promise<string | null>;
}) {
  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Follow new messages, unless the player has scrolled up to read older ones.
  useEffect(() => {
    if (atEnd.current) list.current!.scrollTop = list.current!.scrollHeight;
  }, [feed]);

  const say = async (body: string, typed: boolean) => {
    if (!body || sending) return;
    setSending(true);
    const error = await onSend(body);
    setProblem(error);
    if (!error) {
      atEnd.current = true;
      if (typed) setText("");
    }
    setSending(false);
  };
  const submit = () => say(text.trim(), true);

  return (
    <>
      <div
        ref={list}
        className={styles.messages}
        role="log"
        aria-label="Messages"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {feed.length === 0 && <p className={styles.quiet}>No messages yet.</p>}
        {feed.map((x) => {
          if (!isMessage(x))
            return (
              <p key={x.key} className={styles.note}>
                {x.sold_to ? `${x.player} sold to ${team(x.sold_to)?.code} for ₹${crore(x.sold_lakh ?? 0)} Cr` : `${x.player} unsold`}
                {x.created_at && <time dateTime={x.created_at}>{shortTime(x.created_at)}</time>}
              </p>
            );
          const mine = x.participant_id === myId;
          return (
            <div key={x.key} className={styles.message} data-mine={mine}>
              <span className={styles.from}>
                <i style={{ background: team(x.participant_id)?.colour }} aria-hidden="true" />
                {mine ? "You" : team(x.participant_id)?.code ?? "Admin"}
                {x.created_at && <time dateTime={x.created_at}>{shortTime(x.created_at)}</time>}
              </span>
              <p>{x.body}</p>
            </div>
          );
        })}
      </div>
      {problem && <p className={styles.problem} role="alert">{problem}</p>}
      {canSend && !text && <div className={styles.quick} role="group" aria-label="Quick answers">{["Deal", "Too costly", "Howzat!"].map((t) => <button key={t} type="button" disabled={sending} onClick={() => void say(t, false)}>{t}</button>)}</div>}
      {canSend && <form
        className={styles.compose}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Message" aria-label="Message" autoComplete="off" enterKeyHint="send" />
        <button type="submit" disabled={sending}>Send</button>
      </form>}
    </>
  );
}
