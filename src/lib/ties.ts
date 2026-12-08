/**
 * Brand-neutral handling of tied scores.
 *
 * Fit scores are whole numbers, so ties are common. A plain stable sort hands
 * every tie to whichever product comes first in its catalog file, which means
 * the brands listed first quietly win the close calls. Two rules replace that:
 *
 *   1. Within a tie, order by a hash of the golfer's profile and the product
 *      id. The same golfer always gets the same answer, but the order differs
 *      from golfer to golfer, so no brand gains from its place in a file.
 *   2. Say when picks are tied, instead of presenting a coin-flip as a ranking
 *      (competition ranks like "3=", and a "tied with" list).
 */

/** 32-bit FNV-1a hash: fast, deterministic, no dependencies. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Sort by score, highest first; ties ordered by the neutral key, never by
 *  input order. Returns a new array. */
export function sortByScoreNeutral<T extends { score: number }>(
  items: T[],
  idOf: (item: T) => string,
  profileKey: string
): T[] {
  return items
    .map((item) => ({ item, key: fnv1a(`${profileKey}|${idOf(item)}`) }))
    .sort((a, b) => b.item.score - a.item.score || a.key - b.key)
    .map((x) => x.item);
}

/** Places for picks in display order: 1, 2, 3=, 3=, 5 … A pick that scored
 *  the same as an earlier one shares its place. For a list sorted by score
 *  these are standard competition ranks. */
export function competitionRanks(scores: number[]): string[] {
  return scores.map((s, i) => {
    const first = scores.indexOf(s);
    const tied = scores.filter((x) => x === s).length > 1;
    return `${first + 1}${tied ? '=' : ''}`;
  });
}

/** For each chosen id, the other candidates that scored exactly the same. */
export function tiedWith<T extends { score: number }>(
  chosen: T[],
  all: T[],
  idOf: (item: T) => string
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of chosen) {
    const others = all.filter((x) => x.score === c.score && idOf(x) !== idOf(c)).map(idOf);
    if (others.length) out[idOf(c)] = others;
  }
  return out;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

/** "Tied for first" for a shared place like "1=", or null when not tied. */
export function tiedPlaceLabel(place: string | undefined): string | null {
  if (!place?.endsWith('=')) return null;
  const n = Number.parseInt(place, 10);
  return `Tied for ${ORDINALS[n - 1] ?? `#${n}`}`;
}
