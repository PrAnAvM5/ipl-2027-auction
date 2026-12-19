import "server-only";
import { supabasePublicConfig } from "@/lib/env";
import { supabaseServer } from "@/lib/supabase/server";

export interface Me {
  userId: string;
  email: string | null;
  participant: {
    id: string;
    franchiseCode: string;
    displayName: string;
    isAdmin: boolean;
  } | null;
}

/** Who is signed in, and which franchise (if any) their email is linked to. Null when signed out. */
export async function getMe(): Promise<Me | null> {
  if (!supabasePublicConfig()) return null; // no database configured (e.g. a bare local build)
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: p } = await supabase
    .from("participants")
    .select("id, franchise_code, display_name, is_admin")
    .eq("user_id", data.user.id)
    .maybeSingle();
  return {
    userId: data.user.id,
    email: data.user.email ?? null,
    participant: p
      ? { id: p.id, franchiseCode: p.franchise_code, displayName: p.display_name, isAdmin: p.is_admin }
      : null,
  };
}
