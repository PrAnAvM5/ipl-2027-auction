"use client";
import { createContext, type ReactNode, useContext } from "react";
import type { First } from "@/lib/me";

const Context = createContext<First>({});
/** What came along with the page, so its parts don't have to ask for it again. */
export const FirstData = ({ value, children }: { value: First; children: ReactNode }) => <Context value={value}>{children}</Context>;
export const useFirst = () => useContext(Context);
