"use client";
import { createBrowserClient } from "@supabase/ssr";
import { supabasePublicConfig } from "@/lib/env";
import { gameIdFrom } from "@/lib/game";

let client: ReturnType<typeof createBrowserClient> | null = null;

/**
 * One Supabase client per browser tab, signed in from the session cookies. Every call says which game the
 * page is showing; the database checks that this person is really in it.
 */
export function supabaseBrowser() {
  if (client) return client;
  const cfg = supabasePublicConfig();
  if (!cfg) throw new Error("Supabase is not configured.");
  client = createBrowserClient(cfg.url, cfg.anonKey, {
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const game = gameIdFrom(window.location.pathname);
        if (game === null || !String(input instanceof Request ? input.url : input).includes("/rest/v1/")) return fetch(input, init);
        const headers = new Headers(init?.headers);
        headers.set("x-game", String(game));
        return fetch(input, { ...init, headers });
      },
    },
  });
  return client;
}
