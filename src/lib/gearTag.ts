/**
 * Equipment-only session labels for the learning log.
 *
 * Launch-monitor session tags are free text the golfer or fitter typed
 * ("Qi10 LS 9°", "3H gamer", sometimes "John's driver"). The learning log is
 * anonymous by construction, so before a tag is stored every word that isn't
 * plainly about equipment is dropped: brand and model words from our catalogs,
 * lofts and numbers, club types and a few fitting terms survive; anything else
 * (a name, a note) does not.
 */
import headsDb from './heads.json';
import shaftsDb from './shafts.json';
import stockShaftsDb from './stockShafts.json';
import clubsDb from './clubs.json';

const FITTING_WORDS = [
  'driver', 'wood', 'woods', 'fairway', 'hybrid', 'hybrids', 'rescue', 'iron', 'irons', 'utility',
  'mini', 'gamer', 'current', 'old', 'new', 'test', 'rehit', 'baseline', 'stock', 'shaft', 'head',
  'loft', 'std', 'standard', 'upright', 'flat', 'draw', 'fade', 'neutral', 'adjusted', 'setting',
  'low', 'mid', 'high', 'spin', 'launch', 'heavy', 'light', 'weight', 'back', 'front', 'heel', 'toe',
  'short', 'long', 'tipped', 'flex', 'l', 'a', 'r', 's', 'x', 'tx', 'regular', 'stiff', 'senior',
  'ladies', 'ls', 'lst', 'max', 'sft', 'hl', 'tour', 'pro', 'plus', 'k', 'd', 'td', 'tdmax',
];

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9+]+/).filter(Boolean);

function catalogNames(): string[] {
  const out: string[] = [];
  const add = (x: unknown) => {
    const e = x as { brand?: unknown; model?: unknown; madeBy?: unknown };
    for (const v of [e.brand, e.model, e.madeBy]) if (typeof v === 'string') out.push(v);
  };
  (headsDb as { heads: unknown[] }).heads.forEach(add);
  (shaftsDb as { shafts: unknown[] }).shafts.forEach(add);
  (stockShaftsDb as { shafts: unknown[] }).shafts.forEach(add);
  const clubs = clubsDb as Record<string, unknown>;
  for (const v of Object.values(clubs)) if (Array.isArray(v)) v.forEach(add);
  return out;
}

// Names with an apostrophe also count without it: golfers type "kaili".
const VOCAB = new Set<string>([
  ...FITTING_WORDS,
  ...catalogNames().flatMap((n) => [...words(n), ...words(n.replace(/['’‘]/g, ''))]),
]);

/** Numbers, lofts and club shorthand (9, 10.5°, -1, +1.5, 3w, 4h, 17°), and
 *  model codes that mix letters and digits (Qi10, TSR3, 6X). Names almost
 *  never mix the two. */
const GEAR_TOKEN = /^[+-]?\d+(?:\.\d+)?°?$|^\d+(?:w|h|i|wood|iron|hybrid|hy|ut)$/i;
const MODEL_CODE = /^(?=.*[a-z])(?=.*\d)[a-z0-9+-]{2,12}$/i;

/** The tag with every non-equipment word removed; 'session' when nothing is left. */
export function gearOnlyTag(raw: unknown): string {
  if (typeof raw !== 'string') return 'session';
  const kept = raw
    .split(/\s+/)
    .map((t) => t.replace(/^[^\w+-]+|[^\w°]+$/g, ''))
    .filter((t) => t && (GEAR_TOKEN.test(t) || MODEL_CODE.test(t) || words(t).every((w) => VOCAB.has(w))));
  const tag = kept.join(' ').slice(0, 80).trim();
  return tag || 'session';
}
