export interface Answer { data: unknown; state: "loading" | "ready" | "failed" }
/** One question to the database and its latest answer. */
export interface Kept {
  answer: Answer;
  /** What the answer belongs to; a new key means that something changed since. */
  key: string | null;
  at: number;
  /** The key of the question on its way, if any. */
  asking: string | null;
  turn: number;
  listeners: Set<() => void>;
  /** Asks the last question again. */
  again?: () => void;
}
export const newKept = (answer: Answer): Kept => ({ answer, key: null, at: 0, asking: null, turn: 0, listeners: new Set() });

/** Whether to ask again. Without a key of its own a part of the page is happy with any recent answer. */
export function needed(k: Kept, key: string, now: number, fresh: number): boolean {
  if (k.asking !== null && (k.asking === key || key === "null")) return false;
  return k.answer.state !== "ready" || (k.key !== key && key !== "null") || now - k.at > fresh;
}

/** Something changed that this answer, or the one on its way, may not know about. */
export function outdate(k: Kept) {
  k.at = -Infinity;
  k.asking = null;
}

/** The name of a question: the function, and what it was asked about. */
export const question = (fn: string, args: Record<string, unknown>) => (Object.keys(args).length ? `${fn}${JSON.stringify(args)}` : fn);
