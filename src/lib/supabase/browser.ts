"use client";
import { createBrowserClient } from "@supabase/ssr";
import { supabasePublicConfig } from "@/lib/env";

let client: ReturnType<typeof createBrowserClient> | null = null;

/** One Supabase client per browser tab, signed in from the session cookies. */
export function supabaseBrowser() {
  if (client) return client;
  const cfg = supabasePublicConfig();
  if (!cfg) throw new Error("Supabase is not configured.");
  client = createBrowserClient(cfg.url, cfg.anonKey);
  return client;
}
