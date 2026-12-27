/** A name without accents, dots and capitals. */
export const plain = (s: string) => s.normalize("NFD").toLowerCase().replace(/[^a-z ]/g, "").replace(/ +/g, " ").trim();

/** How many letters to change, add or drop to get from one to the other. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** The same person spelled differently: "Varun Chakaravarthy", "Auqib Nabi Dar". */
export function alike(a: string, b: string): boolean {
  const [x, y] = [a.split(" "), b.split(" ")], [few, many] = x.length <= y.length ? [x, y] : [y, x];
  if (few.length > 1 && few.every((w) => many.includes(w))) return true;
  return Math.min(a.length, b.length) >= 8 && x[0][0] === y[0][0] && apart(a, b) <= 2;
}
