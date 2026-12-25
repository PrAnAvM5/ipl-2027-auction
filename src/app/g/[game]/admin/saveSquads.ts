import { download } from "@/lib/download";
import { supabaseBrowser } from "@/lib/supabase/browser";

/** Downloads every squad as a file that "Load squads" can read again. Returns what went wrong, or null. */
export async function saveSquads(gameName: string): Promise<string | null> {
  const { data, error } = await supabaseBrowser().rpc("admin_export");
  if (error || !data) return "Couldn’t save the squads. Check your connection and try again.";
  download(`${gameName.replace(/[^\w-]+/g, "_")}_squads_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), "application/json");
  return null;
}
