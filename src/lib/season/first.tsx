"use client";
import { createContext, type ReactNode, useContext, useState } from "react";
import type { First } from "@/lib/me";

interface Came { first: First; /** When the page opened: what came with it gets old like any other answer. */ at: number }
const Context = createContext<Came>({ first: {}, at: 0 });
/** What came along with the page, so its parts don't have to ask for it again. */
export function FirstData({ value, children }: { value: First; children: ReactNode }) {
  const [at] = useState(() => Date.now());
  return <Context value={{ first: value, at }}>{children}</Context>;
}
export const useCame = () => useContext(Context);
