/**
 * Guards for the result emails (/api/share, /api/bag-share).
 *
 * Those routes send mail from our domain to addresses the visitor types, so
 * anything a request can put into the message is a way to send spam or
 * phishing that looks like it came from us. The rules:
 *   - product names, specs and links come from our own catalogs by id, never
 *     from the request;
 *   - free text the visitor or the AI wrote (a note, a sender name, the
 *     rationale) is kept, but links and web addresses are removed and its
 *     length is capped.
 */

/** URLs, www. hosts and bare domains ("example.com/path"). Decimals such as
 *  "10.5" don't match: a domain needs a letter-only ending. */
const LINKISH =
  /\b(?:[a-z][a-z0-9+.-]*:\/\/\S+|www\.\S+|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}\b(?:\/\S*)?)/gi;

/** Free text with every link or web address removed, trimmed to `max`. */
export function stripLinks(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  return text
    .replace(LINKISH, '[link removed]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .slice(0, max)
    .trim();
}

/** A person's name for a subject line: letters, spaces, apostrophes,
 *  hyphens and periods only, no links, at most `max` characters. */
export function cleanName(text: unknown, max = 40): string {
  return stripLinks(text, 200)
    .replace(/\[link removed\]/g, '')
    .replace(/[^\p{L}\p{M} '.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Deep copy of `value` that is safe to render: every string has its links
 * removed and is capped, numbers must be finite, arrays and objects are
 * size-limited. `replace` lets the caller swap or drop objects (e.g. put the
 * catalog's copy of a club in place of the request's); returning `undefined`
 * drops the object.
 */
export function scrubForEmail(
  value: unknown,
  replace?: (obj: Record<string, unknown>) => Record<string, unknown> | undefined,
  depth = 0
): unknown {
  if (depth > 8) return undefined;
  if (typeof value === 'string') return stripLinks(value, 1500);
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 40)
      .map((v) => scrubForEmail(v, replace, depth + 1))
      .filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    let obj = value as Record<string, unknown>;
    if (replace) {
      const swapped = replace(obj);
      if (swapped === undefined) return undefined;
      if (swapped !== obj) return swapped; // trusted catalog data, used as-is
      obj = swapped;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj).slice(0, 60)) {
      const scrubbed = scrubForEmail(v, replace, depth + 1);
      if (scrubbed !== undefined) out[k] = scrubbed;
    }
    return out;
  }
  return undefined;
}
