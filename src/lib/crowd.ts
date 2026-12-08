import type { SwingProfile } from './types';
import { getSpeedBand } from './fittingEngine';
import { getKv } from '@/lib/kv';

/**
 * Crowdsourcing data layer.
 *
 * Every completed fitting (with consent — see ConsentCheckbox) contributes
 * an anonymous record. Records are grouped into COHORTS so we can surface
 * "golfers like you most often chose X" social proof and, once enough data
 * accumulates, feed a bounded outcome-weighted prior into the engine.
 *
 * A cohort is the intersection of the three swing traits that most change
 * which driver fits: speed band × handicap bucket × miss pattern. It is
 * deliberately coarse so cohorts fill up fast enough to be useful, and it
 * carries NO personally identifying information.
 */

export type MissCohort = 'slice' | 'hook' | 'straight';

export function getMissCohort(profile: SwingProfile): MissCohort {
  if (profile.needsDrawBias) return 'slice'; // slicer → needs draw bias
  if (profile.needsFadeBias) return 'hook'; // hooker → needs fade bias
  return 'straight';
}

/**
 * Stable cohort key: `${speedBand}|${handicap}|${miss}`.
 * e.g. "97to104|low_1to7|straight". Players sharing a key are treated as
 * "golfers like you" for social proof and the crowd prior.
 */
export function getCohortKey(profile: SwingProfile): string {
  const band = getSpeedBand(profile.clubSpeedMph);
  const hcp = profile.handicap ?? 'mid_8to14';
  const miss = getMissCohort(profile);
  return `${band}|${hcp}|${miss}`;
}

/** Minimum contributed fittings before the homepage shows the fittings count
 *  (more than 100), so a handful of early fittings isn't presented as a
 *  crowd. The cohort "golfers like you" proof has its own, lower
 *  floor (COHORT_PROOF_MIN_FITTINGS). */
export const SOCIAL_PROOF_MIN_COUNT = 101;

// ─── KV key conventions ─────────────────────────────────────────────────────
/** Global running total of contributed fittings (for the social-proof counter). */
export const CROWD_FITTING_COUNT_KEY = 'crowd:fitting_count';
/** Per-cohort list of session ids — lets Phase-2 aggregation find a cohort's
 *  sessions without scanning every session key. */
export const cohortSessionIndexKey = (cohortKey: string) => `crowd:cohort-index:${cohortKey}`;
/** Aggregated outcome table for a cohort (written by the Phase-2 job). */
export const cohortStatsKey = (cohortKey: string) => `crowd:cohort:${cohortKey}`;

/** Cap on how many session ids we retain per cohort index (most recent N). */
export const COHORT_INDEX_MAX = 2000;

// ─── Rating record keys ─────────────────────────────────────────────────────
/** Fitting session ids are short random strings made in the browser. */
export const isSessionId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(v);

/**
 * What /api/recommend actually served for a session: the cohort and the #1
 * head the server computed. /api/session (the fitting counter and cohort
 * impressions) and /api/rating count against this record and ignore the
 * cohort or head a browser sends, so nobody can inflate the public numbers or
 * nudge a head's crowd prior by posting made-up values.
 */
export interface ServedFit {
  cohortKey: string;
  topHeadId: string;
  at: string;
}
export const servedFitKey = (sessionId: string) => `fit:served:${sessionId}`;
const SERVED_FIT_TTL = 7 * 86400;

export async function recordServedFit(sessionId: string, fit: ServedFit): Promise<void> {
  const kv = await getKv();
  await kv.set(servedFitKey(sessionId), JSON.stringify(fit), { ex: SERVED_FIT_TTL });
}

export async function getServedFit(sessionId: string): Promise<ServedFit | null> {
  const kv = await getKv();
  const raw = await kv.get<string | ServedFit>(servedFitKey(sessionId));
  if (!raw) return null;
  const fit = (typeof raw === 'string' ? JSON.parse(raw) : raw) as ServedFit;
  return typeof fit?.cohortKey === 'string' && typeof fit?.topHeadId === 'string' ? fit : null;
}

/** Claims a one-time slot (e.g. "this served fit has been counted"). True the
 *  first time for a given key, false after; the slot expires with the fit. */
export async function claimOnce(key: string): Promise<boolean> {
  const kv = await getKv();
  return (await kv.set(key, 1, { nx: true, ex: SERVED_FIT_TTL })) === 'OK';
}

export const ratingKey = (id: string) => `rating:${id}`;
export const ratingBySessionKey = (sessionId: string) => `rating:by-session:${sessionId}`;
export const ratingByHeadKey = (headId: string) => `rating:by-head:${headId}`;
export const RATING_INDEX_KEY = 'rating:all';

/** A user's outcome rating of the recommendation they received. */
export interface RatingRecord {
  id: string;
  timestamp: string;
  sessionId: string;
  cohortKey?: string;
  /** The head the rating is about (defaults to the #1 recommendation). */
  headId: string;
  /** "Was this helpful?" — the primary satisfaction signal. */
  helpful: boolean;
  /** Optional: did they say they bought / plan to buy it. */
  purchased?: boolean;
}

// ─── Cohort aggregation + crowd prior ──────────────────────────────
//
// Per cohort we keep a KV hash `crowd:cohort:<key>` of per-head outcome
// counters (atomic HINCRBY — no read-modify-write races):
//   `${headId}:shown`  — times this head was the #1 recommendation
//   `${headId}:hy`     — "helpful = yes" ratings
//   `${headId}:hn`     — "helpful = no" ratings
//   `${headId}:buy`    — Awin-attributed purchases (written until Oct 2026,
//                        when links stopped carrying a session id; read for
//                        reporting only, never as an input)
// Head ids never contain ':' so the field split is unambiguous.

/** Cohort social proof floor — "N golfers like you" appears at/above this.
 *  Deliberately low (a belonging signal, honest even when small). */
export const COHORT_PROOF_MIN_FITTINGS = 5;
/** "Most popular pick" claim needs real outcome data, not just impressions. */
export const COHORT_PROOF_MIN_OUTCOMES = 8;

/** The engine prior stays a no-op until a cohort is this established. Higher
 *  than the display floor because changing recommendations is riskier than
 *  showing a count. */
export const PRIOR_MIN_FITTINGS = 25;
/** Helpful / not-helpful ratings only. Purchases never count toward it. */
export const PRIOR_MIN_OUTCOMES = 10;
/** A single head needs this many impressions before it earns any nudge. */
export const PRIOR_MIN_HEAD_SHOWN = 5;
/** Hard cap on the crowd nudge (points). Breaks ties; never overrides fit.
 *  Same ceiling philosophy as the Grint signals. */
export const CROWD_PRIOR_BOUND = 6;
/** Maps a head's outcome-rate gap above the cohort mean to points. */
export const CROWD_PRIOR_SCALE = 20;

export interface CohortHeadStat {
  headId: string;
  shown: number;
  helpfulYes: number;
  helpfulNo: number;
  purchased: number;
}
export interface CohortStats {
  fittings: number; // total impressions (sum of shown)
  outcomeCount: number; // helpful responses (yes + no); purchases never count
  heads: CohortHeadStat[];
}
export interface CohortProof {
  fittings: number;
  /** Head with the most helpful ratings in the cohort, if enough data. */
  topHeadId?: string;
  topHeadShare?: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Parse a raw KV hash into structured cohort stats. Pure — unit-testable. */
export function parseCohortHash(hash: Record<string, unknown> | null): CohortStats {
  const heads: Record<string, CohortHeadStat> = {};
  if (hash) {
    for (const [field, val] of Object.entries(hash)) {
      const sep = field.lastIndexOf(':');
      if (sep <= 0) continue;
      const headId = field.slice(0, sep);
      const metric = field.slice(sep + 1);
      const n = typeof val === 'number' ? val : parseInt(String(val), 10) || 0;
      const h = (heads[headId] ??= {
        headId,
        shown: 0,
        helpfulYes: 0,
        helpfulNo: 0,
        purchased: 0,
      });
      if (metric === 'shown') h.shown = n;
      else if (metric === 'hy') h.helpfulYes = n;
      else if (metric === 'hn') h.helpfulNo = n;
      else if (metric === 'buy') h.purchased = n;
    }
  }
  const list = Object.values(heads);
  return {
    fittings: list.reduce((s, h) => s + h.shown, 0),
    outcomeCount: list.reduce((s, h) => s + h.helpfulYes + h.helpfulNo, 0),
    heads: list,
  };
}

/**
 * Bounded crowd prior: headId → point nudge for scoreHeads. Pure & gated:
 *   - no-op until the cohort clears PRIOR_MIN_FITTINGS + PRIOR_MIN_OUTCOMES
 *   - a head needs PRIOR_MIN_HEAD_SHOWN impressions to earn a nudge
 *   - learns from the helpful RATE, not raw counts, so popular heads don't
 *     snowball purely on volume
 *   - nudges are centered on the cohort mean and clamped to ±CROWD_PRIOR_BOUND
 *
 * Awin-reported purchases are deliberately NOT an input, not even to the
 * activation gate: affiliate outcomes must never move a recommendation (the
 * Terms promise this). They still feed the display-only cohort summary.
 */
export function computeCrowdPrior(stats: CohortStats | null): Record<string, number> {
  const prior: Record<string, number> = {};
  const ratingCount = stats?.heads.reduce((s, h) => s + h.helpfulYes + h.helpfulNo, 0) ?? 0;
  if (!stats || stats.fittings < PRIOR_MIN_FITTINGS || ratingCount < PRIOR_MIN_OUTCOMES) {
    return prior;
  }
  const scored: Array<{ id: string; score: number }> = [];
  for (const h of stats.heads) {
    if (h.shown < PRIOR_MIN_HEAD_SHOWN) continue;
    const ratings = h.helpfulYes + h.helpfulNo;
    const helpfulRate = ratings > 0 ? h.helpfulYes / ratings : 0.5; // neutral w/o ratings
    // 0.6 scales the helpful rate into nudge points; with CROWD_PRIOR_SCALE it
    // caps how far ratings can move a head.
    scored.push({ id: h.headId, score: 0.6 * helpfulRate });
  }
  if (scored.length < 2) return prior; // need a comparison set
  const mean = scored.reduce((s, x) => s + x.score, 0) / scored.length;
  for (const x of scored) {
    const nudge = clamp((x.score - mean) * CROWD_PRIOR_SCALE, -CROWD_PRIOR_BOUND, CROWD_PRIOR_BOUND);
    // Whole points, like every other head score, so a nudge can't split a tie
    // by a fraction.
    const whole = Math.sign(nudge) * Math.round(Math.abs(nudge));
    if (whole !== 0) prior[x.id] = whole;
  }
  return prior;
}

/** Display-side summary. Pure & gated by the (low) social-proof floor. */
export function summarizeCohort(stats: CohortStats | null): CohortProof | null {
  if (!stats || stats.fittings < COHORT_PROOF_MIN_FITTINGS) return null;
  // Helpful ratings only: purchases (affiliate sales) never shape what the
  // "golfers like you" line says.
  const ranked = stats.heads
    .map((h) => ({ headId: h.headId, signal: h.helpfulYes }))
    .filter((h) => h.signal > 0)
    .sort((a, b) => b.signal - a.signal);
  const totalSignal = ranked.reduce((s, h) => s + h.signal, 0);
  if (totalSignal >= COHORT_PROOF_MIN_OUTCOMES && ranked[0]) {
    return { fittings: stats.fittings, topHeadId: ranked[0].headId, topHeadShare: ranked[0].signal / totalSignal };
  }
  return { fittings: stats.fittings };
}

// ─── KV writers / reader (server-only; dynamic kv import) ───────────────────
export async function recordCohortShown(cohortKey: string, headId: string): Promise<void> {
  const kv = await getKv();
  await kv.hincrby(cohortStatsKey(cohortKey), `${headId}:shown`, 1);
}
export async function recordCohortHelpful(
  cohortKey: string,
  headId: string,
  helpful: boolean
): Promise<void> {
  const kv = await getKv();
  await kv.hincrby(cohortStatsKey(cohortKey), `${headId}:${helpful ? 'hy' : 'hn'}`, 1);
}
export async function getCohortStats(cohortKey: string): Promise<CohortStats> {
  const kv = await getKv();
  const hash = await kv.hgetall<Record<string, unknown>>(cohortStatsKey(cohortKey));
  return parseCohortHash(hash);
}
