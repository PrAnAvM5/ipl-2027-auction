"use client";
import { type ReactNode, useEffect, useRef } from "react";
import styles from "./room.module.css";

/** A page over the auction, with the live player still visible on top. */
export function Sheet({ title, hint, live, onClose, children }: { title: string; hint?: string; live: ReactNode; onClose: () => void; children: ReactNode }) {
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
        <h2>{title}{hint && <small>{hint}</small>}</h2>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {children}
    </dialog>
  );
}
