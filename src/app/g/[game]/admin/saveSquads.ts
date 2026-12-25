import { supabaseBrowser } from "@/lib/supabase/browser";

/** Downloads every squad as a file that "Load squads" can read again. Returns what went wrong, or null. */
export async function saveSquads(gameName: string): Promise<string | null> {
  const { data, error } = await supabaseBrowser().rpc("admin_export");
  if (error || !data) return "Couldn’t save the squads. Check your connection and try again.";
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${gameName.replace(/[^\w-]+/g, "_")}_squads_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return null;
}
