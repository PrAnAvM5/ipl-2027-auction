export type Block = { kind: "heading" | "text"; text: string } | { kind: "list"; items: string[] };

/** The rulebook is plain text: "## " starts a heading, "- " a list item, anything else is a paragraph. */
export function parseRulebook(text: string): Block[] {
  const out: Block[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("- ")) {
      const last = out.at(-1);
      if (last?.kind === "list") last.items.push(line.slice(2));
      else out.push({ kind: "list", items: [line.slice(2)] });
    } else if (/^#+\s/.test(line)) out.push({ kind: "heading", text: line.replace(/^#+\s+/, "") });
    else out.push({ kind: "text", text: line });
  }
  return out;
}
