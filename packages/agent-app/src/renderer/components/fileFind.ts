/** The most matches Find marks in one file. A count that reached it is shown as "5000+": it is a floor, never the whole truth. */
export const FIND_MATCH_LIMIT = 5000;

/** Start offsets of every case-insensitive, non-overlapping match of `query` in `text`, up to FIND_MATCH_LIMIT. */
export function findMatches(text: string, query: string): number[] {
  if (!query) return [];
  const positions: number[] = [];
  const needle = query.toLowerCase(), hay = text.toLowerCase();
  let at = 0;
  while (positions.length < FIND_MATCH_LIMIT) {
    const found = hay.indexOf(needle, at);
    if (found === -1) break;
    positions.push(found);
    at = found + needle.length;
  }
  return positions;
}
