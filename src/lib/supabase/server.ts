import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabasePublicConfig } from "@/lib/env";

/**
 * Supabase client for server components, route handlers and server actions, signed in as the visitor.
 * Pass the game a page is about; the database checks that the visitor is in it.
 */
export async function supabaseServer(game?: number) {
  const cfg = supabasePublicConfig();
  if (!cfg) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY).");
  const store = await cookies();
  return createServerClient(cfg.url, cfg.anonKey, {
    global: { headers: game ? { "x-game": String(game) } : {} },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a server component, where cookies are read-only; proxy.ts refreshes them instead.
        }
      },
    },
  });
}
