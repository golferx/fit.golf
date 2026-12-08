/**
 * The Grint → fit.golf data mapping & scoring layer.
 *
 * Pure functions, no I/O. Takes raw responses from Grint endpoints and
 * normalises them into the shapes our fitting engine + rationale prompt
 * already understand.
 *
 * What Grint gives us that the existing engine couldn't get on its own:
 *   1. Verified handicap index → bucketed for our scoring tables
 *   2. Dexterity (`hand: "Right" | "Left"`)
 *   3. Current driver in the bag → cross-reference against heads.json
 *      and historicalDrivers for the rationale prompt's
 *      "isCurrentDriverRecommended" / upgrade framing
 *   4. Round history → consistency + accuracy signals (fairway%, GIR%,
 *      score variance, trend direction). These are signals the launch
 *      monitor doesn't capture and they meaningfully change which family
 *      we should bias toward (high fairway% + low GIR = distance fine,
 *      iron play is the gap; low fairway% = max-forgiveness or draw-bias
 *      bias even before we see swing data).
 *
 * What Grint does NOT give us: club speed, launch angle, spin rate,
 * attack angle, etc. Those still come from the launch-monitor inputs.
 */

import type { SwingProfile, HeadEntry } from './types';
import type { NormalisedGrintEquipment } from './grint';
import type { KnownCarries } from './bagGapping';
import { isPlausibleCarry } from './bagGapping';
import { HISTORICAL_DRIVERS } from './historicalDrivers';

// ─── Handicap bucketing ────────────────────────────────────────────────────

export type HandicapBucket =
  | 'scratch_plus'
  | 'low_1to7'
  | 'mid_8to14'
  | 'highMid_15to20'
  | 'high_21plus';

/**
 * Bucket a numeric handicap index into the engine's existing handicap
 * scoring categories. Negative indexes (plus handicaps) map to scratch_plus.
 *
 * @example
 *   bucketHandicap(-2.4) // 'scratch_plus'
 *   bucketHandicap(0)    // 'scratch_plus'
 *   bucketHandicap(11.2) // 'mid_8to14'
 *   bucketHandicap(18)   // 'highMid_15to20'
 *   bucketHandicap(24.5) // 'high_21plus'
 */
export function bucketHandicap(idx: number | string | null | undefined): HandicapBucket | null {
  if (idx === null || idx === undefined) return null;
  const n = typeof idx === 'number' ? idx : parseFloat(String(idx));
  if (!Number.isFinite(n)) return null;
  if (n < 1) return 'scratch_plus';
  if (n <= 7) return 'low_1to7';
  if (n <= 14) return 'mid_8to14';
  if (n <= 20) return 'highMid_15to20';
  return 'high_21plus';
}

/**
 * Grint's /v4/users/current returns `handicap` as an array of records
 * (a user can have multiple handicap conventions — WHS, GHAP, FVG).
 * Pick the default entry and pull out the numeric index. Falls back to
 * `trending` if `handicap` itself is missing on the chosen record.
 *
 * Response shape (illustrative values):
 *   handicap: [{
 *     is_default: "1", is_valid: false, handicap: 10.6, trending: 10.1,
 *     handicap_text: "10~12", handicap_convention: "WHS", ...
 *   }]
 */
export interface GrintHandicapRecord {
  is_default?: string | number | boolean;
  is_valid?: boolean;
  handicap?: number | string | null;
  trending?: number | string | null;
  handicap_text?: string;
  handicap_convention?: string;
}

export interface NormalisedHandicap {
  /** Current handicap index */
  index: number;
  /** Where the handicap is trending — typically a soft revision indicator */
  trending: number | null;
  /** Career-best handicap (aspiration framing) */
  lowestHandicap: number | null;
  /** Whether the index is WHS-attested vs informal */
  isValid: boolean;
  /** WHS / GHAP / FVG */
  convention: string | null;
  /** % of rounds attested by playing partners — data-quality signal */
  attestPct: number | null;
  /** Pre-formatted display string (e.g. "10~12") if present */
  displayText: string | null;
}

export function extractHandicapIndex(
  field: unknown
): { index: number; record: GrintHandicapRecord } | null {
  const norm = extractHandicap(field);
  if (!norm) return null;
  // Backwards-compatible return shape — `record` reconstructed from normalised fields
  const record: GrintHandicapRecord = {
    handicap: norm.index,
    trending: norm.trending ?? undefined,
    handicap_convention: norm.convention ?? undefined,
    handicap_text: norm.displayText ?? undefined,
    is_valid: norm.isValid,
  };
  return { index: norm.index, record };
}

/**
 * Extract the full normalised handicap record from the /v4/users/current
 * `handicap` field. Handles both the legacy scalar shape and the real
 * array-of-records shape from production.
 */
export function extractHandicap(field: unknown): NormalisedHandicap | null {
  // Scalar (legacy / docs example)
  if (typeof field === 'number') {
    return numericToHandicap(field);
  }
  if (typeof field === 'string') {
    const n = parseFloat(field);
    return Number.isFinite(n) ? numericToHandicap(n) : null;
  }
  if (!Array.isArray(field) || field.length === 0) return null;

  // Prefer the default record; fall back to the first
  const records = field as GrintHandicapRecord[];
  const chosen =
    records.find(
      (r) => r.is_default === '1' || r.is_default === 1 || r.is_default === true
    ) ?? records[0];

  const rawIndex = chosen.handicap ?? chosen.trending;
  if (rawIndex === null || rawIndex === undefined) return null;
  const index = typeof rawIndex === 'number' ? rawIndex : parseFloat(String(rawIndex));
  if (!Number.isFinite(index)) return null;

  return {
    index,
    trending: numOrNull(chosen.trending) ?? null,
    lowestHandicap: numOrNull((chosen as Record<string, unknown>).lowest_handicap) ?? null,
    isValid: chosen.is_valid === true,
    convention: chosen.handicap_convention ?? null,
    attestPct: numOrNull((chosen as Record<string, unknown>).attest_per) ?? null,
    displayText: chosen.handicap_text ?? null,
  };
}

function numericToHandicap(n: number): NormalisedHandicap {
  return {
    index: n,
    trending: null,
    lowestHandicap: null,
    isValid: false,
    convention: null,
    attestPct: null,
    displayText: null,
  };
}

// ─── Dexterity ─────────────────────────────────────────────────────────────

export function mapDexterity(hand: string | undefined): SwingProfile['dexterity'] | null {
  if (!hand) return null;
  const h = hand.trim().toLowerCase();
  if (h.startsWith('left') || h === 'l') return 'Left Handed';
  if (h.startsWith('right') || h === 'r') return 'Right Handed';
  return null;
}

// ─── Driver-in-bag matching ────────────────────────────────────────────────

/**
 * Given the user's current driver from Grint (e.g. brand="TaylorMade",
 * model="Stealth 2 Plus") match it against our 2026 heads database first,
 * then fall back to the historical drivers list for older models.
 *
 * Returns whichever match scored highest, or null if nothing crosses
 * the confidence threshold.
 *
 * Matching strategy (deliberately fuzzy — Grint's free-text model strings
 * can be "Stealth 2", "STEALTH 2 PLUS", "Stealth2+", etc.):
 *   1. Normalise both strings: lowercase, strip punctuation/whitespace
 *   2. Brand must match exactly (after normalisation)
 *   3. Score = longest-common-substring length between model strings
 *   4. Threshold: >=4 chars common substring + brand match
 */
export interface DriverMatch {
  source: 'current' | 'historical';
  id: string;
  brand: string;
  model: string;
  displayName: string; // formatted for UI
  confidence: number; // 0..1
}

export function matchDriverFromBag(
  grintDriver: NormalisedGrintEquipment['driver'] | undefined,
  headsDb: { heads: Pick<HeadEntry, 'id' | 'brand' | 'model'>[] }
): DriverMatch | null {
  if (!grintDriver?.brand || !grintDriver?.model) return null;

  const normBrand = normalise(grintDriver.brand);
  const normModel = normalise(grintDriver.model);

  // 1. Try current heads
  let best: { match: DriverMatch; score: number } | null = null;
  for (const h of headsDb.heads) {
    if (normalise(h.brand) !== normBrand) continue;
    const score = lcsLength(normModel, normalise(h.model));
    if (score < 4) continue;
    const confidence = Math.min(1, score / Math.max(normModel.length, 6));
    if (!best || score > best.score) {
      best = {
        score,
        match: {
          source: 'current',
          id: h.id,
          brand: h.brand,
          model: h.model,
          displayName: `${h.brand} ${h.model}`,
          confidence,
        },
      };
    }
  }

  // 2. Try historical
  for (const h of HISTORICAL_DRIVERS) {
    if (normalise(h.brand) !== normBrand) continue;
    const score = lcsLength(normModel, normalise(h.model));
    if (score < 4) continue;
    const confidence = Math.min(1, score / Math.max(normModel.length, 6));
    if (!best || score > best.score) {
      best = {
        score,
        match: {
          source: 'historical',
          id: h.id,
          brand: h.brand,
          model: h.model,
          displayName: `${h.brand} ${h.model}${h.year ? ` (${h.year})` : ''}`,
          confidence,
        },
      };
    }
  }

  return best?.match ?? null;
}

function normalise(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Longest common contiguous substring length. */
function lcsLength(a: string, b: string): number {
  if (!a || !b) return 0;
  let max = 0;
  const dp: number[] = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : 0;
      if (dp[j] > max) max = dp[j];
      prev = tmp;
    }
  }
  return max;
}

// ─── Round-history analysis ────────────────────────────────────────────────

/**
 * One round shape we care about, derived from `GET /v4/scoring/history`
 * response. We coerce the noisy raw shape into something tight before
 * scoring — Grint returns score fields as strings sometimes.
 */
export interface NormalisedRound {
  scoreId: string;
  date: string; // YYYY-MM-DD
  score: number;
  totalHolesPlayed: number;
  handicapDifferential?: number; // Grint provides this per round
  putts?: number;
  girPct?: number; // 0..100
  fairwayPct?: number; // 0..100
  ob?: number;
  bogeyOnPct?: number;
  /** Tee box played (e.g. "Blue", "White") */
  tees?: string;
  /** Course slope rating for the played tees */
  slope?: number;
  /** Course rating for the played tees */
  rating?: number;
  /** Course identifier — for repeat-play analysis */
  courseId?: string;
  /** Course display name */
  courseName?: string;
  /** True when the round counted toward the WHS handicap */
  usedForHandicap?: boolean;
  /** True when the round was entered as a TOTAL score only (no per-hole
   *  stats). Grint returns all-zero putts/gir/fairway for these, so we must
   *  exclude them from stat averages. */
  isTotalScore?: boolean;
}

interface RawGrintRound {
  score_id?: string;
  date?: string;
  score?: string | number;
  total_holes_played?: string | number;
  handicap_differential?: string | number;
  used_for_handicap?: string | number;
  is_total_score?: string | number | boolean;
  tees?: string;
  slope?: string | number;
  rating?: string | number;
  course?: { course_id?: string | number; name?: string };
  stats?: {
    score?: number;
    putts?: number;
    gir?: number; // already 0..100 in docs example
    fairway?: number;
    ob?: number;
    bogey_on?: number;
  };
}

export function normaliseRounds(rawRounds: RawGrintRound[]): NormalisedRound[] {
  return rawRounds
    .map((r) => {
      const score = numOrNull(r.score) ?? r.stats?.score;
      if (score === undefined || score === null) return null;
      const round: NormalisedRound = {
        scoreId: String(r.score_id ?? ''),
        date: String(r.date ?? ''),
        score,
        totalHolesPlayed: numOrNull(r.total_holes_played) ?? 18,
        handicapDifferential: numOrNull(r.handicap_differential),
        putts: r.stats?.putts,
        girPct: r.stats?.gir,
        fairwayPct: r.stats?.fairway,
        ob: r.stats?.ob,
        bogeyOnPct: r.stats?.bogey_on,
        tees: typeof r.tees === 'string' && r.tees.length > 0 ? r.tees : undefined,
        slope: numOrNull(r.slope),
        rating: numOrNull(r.rating),
        courseId: r.course?.course_id ? String(r.course.course_id) : undefined,
        courseName: r.course?.name,
        usedForHandicap: r.used_for_handicap === '1' || r.used_for_handicap === 1,
        isTotalScore:
          r.is_total_score === true || r.is_total_score === 1 || r.is_total_score === '1',
      };
      return round;
    })
    .filter((r): r is NormalisedRound => r !== null);
}

function numOrNull(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : undefined;
}

export interface RoundHistorySignals {
  sampleSize: number;
  /** Full 18-hole rounds only — for stable averages */
  fullRoundCount: number;
  /** Rounds with genuinely tracked per-hole stats (not total-score entries).
   *  Stat averages are computed over these only. */
  trackedRoundCount: number;
  /** 0..1 weight for how much to trust the stat-derived hints — ramps from a
   *  single tracked round up to full confidence at 4+ tracked rounds. */
  sampleConfidence: number;
  avgScore: number | null;
  avgFairwayPct: number | null;
  avgGirPct: number | null;
  avgPutts: number | null;
  avgOb: number | null;
  /**
   * Direction of the user's recent handicap differentials. 'improving'
   * = recent diffs trending lower (better). Computed from a 5-vs-prev-5
   * window when we have ≥10 samples.
   */
  trend: 'improving' | 'stable' | 'declining' | 'unknown';
  /** Trajectory of driving accuracy — recent tracked rounds vs prior. */
  fairwayTrend: 'improving' | 'stable' | 'declining' | 'unknown';
  /** Trajectory of scoring — recent full rounds vs prior (lower = better). */
  scoreTrend: 'improving' | 'stable' | 'declining' | 'unknown';
  /** Avg "bogey-on" rate across tracked rounds (recorded; not used in the
   *  forgiveness read). */
  avgBogeyOnPct: number | null;
  /**
   * Score variance flag — 'erratic' suggests bias toward forgiveness, 'consistent'
   * means the player can handle a more workable head.
   */
  consistency: 'erratic' | 'consistent' | 'unknown';
  /** Days since most recent round. Null if no rounds. */
  daysSinceLastRound: number | null;
  /**
   * Soft hints derived from fairway/OB rates — the engine's `needsDrawBias`
   * is set from launch-monitor sidespin, but if fairway% is very low and OB
   * is high we should bias toward forgiveness even before we see swing data.
   */
  forgivenessHint: 'high' | 'medium' | 'neutral';
  /** Most-frequently-played tee box label (e.g. "Blue", "White") */
  typicalTees?: string;
  /** % of rounds played from that tee */
  typicalTeesPct?: number;
  /** Distance-need bucket inferred from typical tees + course rating */
  teeDistanceProfile?: 'forward' | 'middle' | 'back' | 'tips' | 'mixed';
  /** Avg course slope across played rounds — context for difficulty */
  avgCourseSlope: number | null;
  /** Avg course rating across played rounds */
  avgCourseRating: number | null;
}

/**
 * Recent-vs-prior trend over an ordered (newest-first) series. Splits the
 * series in half, compares the means, and labels the direction. `higherIsBetter`
 * flips the polarity (true for fairway%, false for score where lower is better).
 * Returns 'unknown' below the minimum sample so we don't read noise.
 */
function windowTrend(
  orderedNewestFirst: (number | undefined)[],
  higherIsBetter: boolean,
  minSample: number,
  threshold: number
): 'improving' | 'stable' | 'declining' | 'unknown' {
  const xs = orderedNewestFirst.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (xs.length < minSample) return 'unknown';
  const half = Math.floor(xs.length / 2);
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const recent = mean(xs.slice(0, half));
  const prior = mean(xs.slice(xs.length - half));
  const delta = recent - prior; // positive = recent values higher
  const improving = higherIsBetter ? delta > threshold : delta < -threshold;
  const declining = higherIsBetter ? delta < -threshold : delta > threshold;
  return improving ? 'improving' : declining ? 'declining' : 'stable';
}

export function analyseRoundHistory(
  rounds: NormalisedRound[],
  /** Verified handicap index, when known — used as a sanity guard so a
   *  low-index player is never pushed to 'high' forgiveness off stats alone. */
  handicapIndex?: number | null
): RoundHistorySignals {
  const empty: RoundHistorySignals = {
    sampleSize: 0,
    fullRoundCount: 0,
    trackedRoundCount: 0,
    sampleConfidence: 0,
    avgScore: null,
    avgFairwayPct: null,
    avgGirPct: null,
    avgPutts: null,
    avgOb: null,
    trend: 'unknown',
    fairwayTrend: 'unknown',
    scoreTrend: 'unknown',
    avgBogeyOnPct: null,
    consistency: 'unknown',
    daysSinceLastRound: null,
    forgivenessHint: 'neutral',
    avgCourseSlope: null,
    avgCourseRating: null,
  };

  if (!rounds.length) return empty;

  // Detect "user never logs per-hole stats" — Grint returns 0 for these
  // fields in that case rather than null/undefined. We can't tell the
  // difference between "tracked and shot 0% fairways" (which would be
  // basically impossible across 5+ rounds anyway) and "didn't track", but
  // if EVERY round has fairway=0 AND gir=0 AND ob=0 it's overwhelmingly
  // likely the user never enters stats. In that case forgivenessHint
  // should stay neutral instead of falsely pegging at 'high'.
  // Sort newest-first by date for trend analysis
  const sorted = [...rounds].sort((a, b) => (a.date < b.date ? 1 : -1));
  const fullRounds = sorted.filter((r) => r.totalHolesPlayed >= 18);

  const avgOf = (vals: (number | undefined)[]): number | null => {
    const xs = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };

  // ─── Tracked-rounds filter (the contamination fix) ─────────────────────
  // Grint returns all-zero putts/gir/fairway for TOTAL-score entries (no
  // per-hole tracking). Averaging those zeros in dragged a scratch player's
  // fairway% down to ~22%. A round has genuine stats only if it's not a
  // total-score entry AND has putts > 0 (you can't play a round in 0 putts).
  const isTracked = (r: NormalisedRound) => !r.isTotalScore && (r.putts ?? 0) > 0;
  const trackedFull = fullRounds.filter(isTracked);
  const trackedSet = trackedFull.length > 0 ? trackedFull : sorted.filter(isTracked);
  const trackedRoundCount = trackedSet.length;
  // If no rounds carry real per-hole stats, we cannot derive a stat hint.
  const statsLookUntracked = trackedRoundCount === 0;

  // Score / course context are valid for every round (always entered); only
  // the per-hole stats must be restricted to tracked rounds.
  const scoreSet = fullRounds.length >= 3 ? fullRounds : sorted;
  const avgScore = avgOf(scoreSet.map((r) => r.score));
  const avgFairwayPct = avgOf(trackedSet.map((r) => r.fairwayPct));
  const avgGirPct = avgOf(trackedSet.map((r) => r.girPct));
  const avgPutts = avgOf(trackedSet.map((r) => r.putts));
  const avgOb = avgOf(trackedSet.map((r) => r.ob));
  // Confidence ramps to full at 4+ tracked rounds (we still advise on a small
  // sample, just with less weight).
  const sampleConfidence = Math.min(trackedRoundCount / 4, 1);
  const avgBogeyOnPct = avgOf(trackedSet.map((r) => r.bogeyOnPct));

  // ─── Driving-accuracy + scoring trajectories (recent vs prior) ─────────
  // The existing `trend` is handicap-differential; these answer the more
  // direct question "is their driving / scoring getting better or worse".
  // fullRounds + trackedSet are newest-first (derived from the sorted list).
  const scoreTrend = windowTrend(fullRounds.map((r) => r.score), false, 6, 2);
  const fairwayTrend = windowTrend(trackedSet.map((r) => r.fairwayPct), true, 6, 7);

  // Trend — recent 5 vs prev 5 handicap differentials
  let trend: RoundHistorySignals['trend'] = 'unknown';
  const diffs = sorted
    .map((r) => r.handicapDifferential)
    .filter((d): d is number => typeof d === 'number');
  if (diffs.length >= 10) {
    const recent = diffs.slice(0, 5).reduce((a, b) => a + b, 0) / 5;
    const prev = diffs.slice(5, 10).reduce((a, b) => a + b, 0) / 5;
    const delta = recent - prev;
    if (delta < -0.6) trend = 'improving';
    else if (delta > 0.6) trend = 'declining';
    else trend = 'stable';
  }

  // Consistency — stdev of differentials (or scores as a fallback)
  let consistency: RoundHistorySignals['consistency'] = 'unknown';
  const sample = diffs.length >= 5 ? diffs : scoreSet.map((r) => r.score);
  if (sample.length >= 5) {
    const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
    const variance =
      sample.reduce((sum, x) => sum + (x - mean) * (x - mean), 0) / sample.length;
    const stdev = Math.sqrt(variance);
    // Differential stdev: ~3 is normal, 5+ is erratic. Score stdev: ~5 is normal, 8+ erratic.
    const threshold = diffs.length >= 5 ? 4.5 : 7.5;
    consistency = stdev > threshold ? 'erratic' : 'consistent';
  }

  // Days since last round
  let daysSinceLastRound: number | null = null;
  if (sorted[0]?.date) {
    const last = new Date(sorted[0].date);
    if (!Number.isNaN(last.getTime())) {
      daysSinceLastRound = Math.floor((Date.now() - last.getTime()) / 86400000);
    }
  }

  // Forgiveness hint — driven primarily by fairway-hit rate, bumped by
  // OB rate and consistency. As a rough guide, mid handicaps hit about half
  // their fairways and high handicaps 35–45%.
  //
  // If the user never logs per-hole stats (all rounds zero across the
  // fairway/gir/ob/putts fields), we cannot derive a forgiveness hint
  // from on-course data and must stay neutral — otherwise we'd treat
  // every untracked round as "0% fairways" and falsely peg the hint
  // at 'high' for the entire user base.
  let forgivenessHint: RoundHistorySignals['forgivenessHint'] = 'neutral';
  if (!statsLookUntracked) {
    if (avgFairwayPct !== null && avgFairwayPct < 40) forgivenessHint = 'high';
    else if (avgFairwayPct !== null && avgFairwayPct < 55) forgivenessHint = 'medium';
    // 1.5+ OB per round is a meaningful tell — bump up one tier
    if (avgOb !== null && avgOb >= 1.5) {
      forgivenessHint = forgivenessHint === 'neutral' ? 'medium' : 'high';
    }
    if (consistency === 'erratic' && forgivenessHint === 'neutral') forgivenessHint = 'medium';
  } else if (consistency === 'erratic') {
    // Even without per-hole stats, an erratic score profile is still a
    // forgiveness signal — just a softer one.
    forgivenessHint = 'medium';
  }

  // Low tracked sample: don't disregard it (the player still wants
  // help), but weight it down. A 'high' read off 1–3 rounds is soft-capped
  // to 'medium' so a couple of noisy rounds can't fully drive the engine.
  if (trackedRoundCount > 0 && trackedRoundCount < 4 && forgivenessHint === 'high') {
    forgivenessHint = 'medium';
  }

  // Handicap sanity guard: a single-digit index should
  // never be pushed to 'high' forgiveness from on-course stats alone. They
  // can handle (and usually want) a more workable head; cap at 'medium'.
  if (typeof handicapIndex === 'number' && handicapIndex <= 7 && forgivenessHint === 'high') {
    forgivenessHint = 'medium';
  }

  // ─── Tee box profile ───────────────────────────────────────────────────
  // Group rounds by tee label and find the most-frequently-played. We
  // only consider full rounds — 9-hole rounds sometimes get logged on a
  // non-standard tee selection and would skew the modal value.
  let typicalTees: string | undefined;
  let typicalTeesPct: number | undefined;
  const teeCounts = new Map<string, number>();
  for (const r of fullRounds) {
    if (!r.tees) continue;
    teeCounts.set(r.tees, (teeCounts.get(r.tees) ?? 0) + 1);
  }
  if (teeCounts.size > 0 && fullRounds.length >= 3) {
    const [topTee, topCount] = Array.from(teeCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    typicalTees = topTee;
    typicalTeesPct = Math.round((topCount / fullRounds.length) * 100);
  }

  // Map tee colour → distance bucket. Conventions vary by region/course
  // but these are the commonly-used colour-coded standards across US
  // courses; unknown labels fall through to undefined.
  const teeDistanceProfile = mapTeeToDistanceBucket(typicalTees, teeCounts);

  // ─── Course difficulty (avg slope + rating) ───────────────────────────
  // Useful as soft context when reading other stats — fairway% of 45% at
  // slope 140 is meaningfully different from 45% at slope 110. We don't
  // yet use these in scoring, but surface for the rationale prompt.
  const avgCourseSlope = avgOf(scoreSet.map((r) => r.slope));
  const avgCourseRating = avgOf(scoreSet.map((r) => r.rating));

  return {
    sampleSize: rounds.length,
    fullRoundCount: fullRounds.length,
    trackedRoundCount,
    sampleConfidence,
    avgScore,
    avgFairwayPct,
    avgGirPct,
    avgPutts,
    avgOb,
    avgBogeyOnPct,
    trend,
    fairwayTrend,
    scoreTrend,
    consistency,
    daysSinceLastRound,
    forgivenessHint,
    typicalTees,
    typicalTeesPct,
    teeDistanceProfile,
    avgCourseSlope,
    avgCourseRating,
  };
}

/**
 * Heuristic mapping from tee labels to distance buckets. US convention:
 *   - Black / Tournament / Tips = back/championship tees
 *   - Blue = back/regular men's
 *   - White = middle/standard
 *   - Gold / Silver = senior
 *   - Red / Green = forward
 * If the top label is < 50% of rounds, the player mixes tees → 'mixed'.
 */
function mapTeeToDistanceBucket(
  topTee: string | undefined,
  counts: Map<string, number>
): RoundHistorySignals['teeDistanceProfile'] {
  if (!topTee) return undefined;
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
  const topShare = (counts.get(topTee) ?? 0) / total;
  if (topShare < 0.5) return 'mixed';

  const t = topTee.toLowerCase();
  if (/(black|tournament|tip|champion)/.test(t)) return 'tips';
  if (/(blue|back)/.test(t)) return 'back';
  if (/(white|middle|regular|men)/.test(t)) return 'middle';
  if (/(gold|silver|senior)/.test(t)) return 'forward';
  if (/(red|green|forward|ladies|jr|junior)/.test(t)) return 'forward';
  return 'mixed';
}

// ─── Per-hole driving analysis ─────────────────────────────────────────────
//
// When a Grint user tracks hole-by-hole shots, we can isolate driving
// performance: par 4s and par 5s are where the tee shot (driver) matters;
// par 3s never use a driver. If a player scores meaningfully worse on
// driving holes than par 3s (relative to par), their tee game is the
// leak — a strong signal to bias toward forgiveness, and a compelling
// rationale story ("your par-5 scoring runs 0.8 over par vs 0.3 on par
// 3s — your driver is costing you").

export type DrivingDifficulty = 'tee-game-weakness' | 'neutral' | 'unknown';

/** One hole from a scorecard. score = 0 means not played / blank. */
export interface NormalisedHole {
  par: number;
  score: number;
  putts?: number;
}
export interface ScorecardRound {
  holes: NormalisedHole[];
}

export interface DrivingSignal {
  difficulty: DrivingDifficulty;
  /** Avg strokes-over-par on par 4s + 5s (driving holes) */
  drivingOverPar: number | null;
  /** Avg strokes-over-par on par 3s (non-driving) */
  par3OverPar: number | null;
  /** drivingOverPar − par3OverPar; positive = driving relatively worse */
  differential: number | null;
  drivingHoleSample: number;
  par3Sample: number;
}

/**
 * Derive a driving-difficulty signal from per-hole scorecards. Returns
 * 'unknown' when there isn't enough hole data to be meaningful (so the
 * caller can fall back to the manual question). Threshold: needs ≥12
 * driving holes and ≥4 par-3 holes (roughly 1 full round of each).
 */
export function analyseDrivingFromHoles(rounds: ScorecardRound[]): DrivingSignal {
  const drivingDeltas: number[] = []; // par 4 + 5
  const par3Deltas: number[] = [];

  for (const round of rounds) {
    for (const hole of round.holes) {
      if (!hole.score || hole.score <= 0 || !hole.par || hole.par <= 0) continue;
      const delta = hole.score - hole.par;
      if (hole.par >= 4) drivingDeltas.push(delta);
      else if (hole.par === 3) par3Deltas.push(delta);
    }
  }

  const drivingHoleSample = drivingDeltas.length;
  const par3Sample = par3Deltas.length;

  if (drivingHoleSample < 12 || par3Sample < 4) {
    return {
      difficulty: 'unknown',
      drivingOverPar: null,
      par3OverPar: null,
      differential: null,
      drivingHoleSample,
      par3Sample,
    };
  }

  const drivingAvg = drivingDeltas.reduce((a, b) => a + b, 0) / drivingHoleSample;
  const par3Avg = par3Deltas.reduce((a, b) => a + b, 0) / par3Sample;
  const differential = drivingAvg - par3Avg;

  // Positive differential beyond ~0.4 strokes = driving holes meaningfully
  // worse than par 3s = tee game is the relative weakness.
  const difficulty: DrivingDifficulty = differential > 0.4 ? 'tee-game-weakness' : 'neutral';

  return {
    difficulty,
    drivingOverPar: Math.round(drivingAvg * 100) / 100,
    par3OverPar: Math.round(par3Avg * 100) / 100,
    differential: Math.round(differential * 100) / 100,
    drivingHoleSample,
    par3Sample,
  };
}

/**
 * Fallback driving-difficulty inference for accounts that DON'T have per-hole
 * shot-tracking but DO have aggregate fairway%/GIR% from manually entered
 * scorecards (the common case — most TheGrint users enter stats but don't
 * use the live-shot tracker).
 *
 * Logic:
 *   - Low fairway % with comparatively-better GIR % → tee game is the
 *     bottleneck (player can hit greens when they're in play; the issue
 *     is getting in play). Returns 'tee-game-weakness'.
 *   - Low fairway % AND low GIR % → both are weak, not tee-specific.
 *     Returns 'neutral' (engine still applies handicap-driven forgiveness).
 *   - High fairway % → driving is fine, not the problem. Returns 'neutral'.
 *   - Stats missing or sample tiny → 'unknown' (caller falls back to ask).
 *
 * Thresholds: fairway% under 40 is "low" by handicap-adjusted norms; the 1.4× ratio of
 * GIR-relative-to-fairway lets us distinguish "irons OK, driver leaks"
 * from "everything leaks."
 */
export function inferDrivingFromAggregates(
  avgFairwayPct: number | null,
  avgGirPct: number | null,
  trackedRoundCount: number
): DrivingDifficulty {
  if (trackedRoundCount < 3) return 'unknown';
  if (avgFairwayPct === null || avgFairwayPct <= 0) return 'unknown';

  // Driving is fine — not the limiting factor
  if (avgFairwayPct >= 55) return 'neutral';

  // Fairway% is low. Is GIR also low (everything leaks) or relatively
  // better (irons compensate for spray = tee is the bottleneck)?
  if (avgGirPct === null || avgGirPct <= 0) {
    // Fairway low, GIR unknown — best we can say is "neutral" so we don't
    // overfit the recommendation on a single signal.
    return 'neutral';
  }

  // Both stats present. Low fairway% AND GIR isn't materially worse than
  // fairway → tee game is the relative weakness. (We don't require GIR >
  // fairway since high-handicap players cap out on GIR even from the
  // fairway; we just need GIR to not be dramatically lower.)
  if (avgFairwayPct < 40 && avgGirPct >= avgFairwayPct * 0.5) {
    return 'tee-game-weakness';
  }

  return 'neutral';
}

/**
 * Normalise a raw Grint scorecard response into the {holes:[{par,score}]}
 * shape analyseDrivingFromHoles expects. Built against the documented
 * hole structure (the live_score.update_hole webhook payload). The actual
 * scorecard-detail endpoint response shape needs validation with a real
 * shot-tracking user — until then this is exercised only by unit tests.
 */
interface RawScorecardHole {
  number?: number | string;
  par?: { men?: string | number; ladies?: string | number } | number | string;
  hole_scores?: Array<{ score?: number | string; putts?: number | string }>;
  score?: number | string;
  putts?: number | string;
}

export function normaliseScorecardHoles(
  rawHoles: RawScorecardHole[],
  gender: 'men' | 'ladies' = 'men'
): NormalisedHole[] {
  return rawHoles
    .map((h) => {
      // Par may be a flat number or a {men, ladies} object
      let par = 0;
      if (typeof h.par === 'object' && h.par !== null) {
        par = numOrNull((h.par as { men?: unknown; ladies?: unknown })[gender]) ?? 0;
      } else {
        par = numOrNull(h.par) ?? 0;
      }
      // Score may be flat or nested in hole_scores[0]
      const score =
        numOrNull(h.score) ?? numOrNull(h.hole_scores?.[0]?.score) ?? 0;
      const putts =
        numOrNull(h.putts) ?? numOrNull(h.hole_scores?.[0]?.putts) ?? undefined;
      return { par, score, putts };
    })
    .filter((h) => h.par > 0);
}

// ─── SwingProfile merge ────────────────────────────────────────────────────

/**
 * What the front-end needs from a Grint connection: the prefill bundle for
 * the intake form + a flag-set for the engine/rationale prompt.
 */
export interface GrintPrefill {
  /** Required-field prefills */
  handicap?: HandicapBucket;
  handicapIndexRaw?: number | null;
  /** Full normalised handicap record — trending, lowest, validity, convention */
  handicapDetail?: NormalisedHandicap;
  dexterity?: SwingProfile['dexterity'];
  /** Current-driver match (matched against our heads/historical lists) */
  currentDriver?: string;
  currentDriverId?: string;
  currentDriverConfidence?: number;
  /** False when the bag had a driver we couldn't map to our catalog — we
   *  still surface its raw "<brand> <model>" as currentDriver so the UI can
   *  acknowledge it, but it isn't linked to a recommendable head. */
  currentDriverMatched?: boolean;
  /** Self-reported driver carry distance — sanity-check on swing speed */
  currentDriverDistanceYds?: number;
  /** Current driver static loft if parsed from characteristic[] */
  currentLoftDeg?: number;
  /** Current driver shaft flex if parsed from characteristic[] */
  currentShaftFlex?: string;
  /** Current driver shaft model if parsed from characteristic[] (e.g. "Ventus Blue 6") */
  currentShaftModel?: string;
  /** Current driver shaft length in inches */
  currentLengthIn?: number;
  /** Current driver lie angle in degrees */
  currentLieDeg?: number;
  /** Full bag context — for brand-affinity framing in the rationale */
  bag?: Array<{ category: string; brand: string; name: string; distanceYds?: number }>;
  /** Bag-flow carry anchors mapped from the Grint bag's per-club distances.
   *  Undefined when the bag has no usable distance data. */
  knownCarries?: KnownCarries;
  /** Round-history signals for the engine + rationale */
  signals: RoundHistorySignals;
  /** Human-readable summary suitable for inclusion in the Claude rationale prompt */
  rationaleSnippet: string;
}

// ─── Grint bag → bag-flow carry anchors ────────────────────────────────────

/** Parse the iron NUMBER a Grint equipment name refers to. Handles the
 *  common self-entry shapes: "4 Iron", "4-iron", "4i", and set-style
 *  "4-PW" / "5-GW" compositions (longest iron is the leading number). */
export function parseIronNumber(name: string): number | undefined {
  const m =
    name.match(/\b([2-9])\s*-?\s*iron\b/i) ??
    name.match(/\b([2-9])\s*i\b/i) ??
    name.match(/\b([2-9])\s*-\s*[PGAS]W\b/i);
  if (!m) return undefined;
  return parseInt(m[1], 10);
}

/**
 * Map a Grint bag's per-club distances onto the bag-flow's KnownCarries
 * anchors. Grint's `club_distance` is player-self-reported, so every value
 * runs through the same plausibility window as manual entry, plus an
 * ordering guard: an anchor that doesn't descend down the bag (3-wood
 * "longer" than the driver) is dropped rather than imported — a typo in
 * Grint shouldn't become a flagged overlap here.
 *
 * Slot mapping:
 *   driver.distanceYds              → driverCarryYds
 *   longest fairway wood            → topSlotCarryYds (their club below driver)
 *   next wood OR longest hybrid     → midCarryYds
 *   lowest-numbered iron w/distance → longestIron + longestIronCarryYds
 */
export function mapGrintToKnownCarries(
  equipment: NormalisedGrintEquipment | null
): KnownCarries | undefined {
  if (!equipment) return undefined;
  const plaus = (n: number | undefined): number | undefined =>
    isPlausibleCarry(n) ? Math.round(n) : undefined;

  const inCategory = (prefixes: string[]) =>
    equipment.fullList.filter((e) => {
      const c = e.category.toLowerCase();
      return prefixes.some((p) => c.startsWith(p));
    });
  const byDistanceDesc = (a: { distanceYds?: number }, b: { distanceYds?: number }) =>
    (b.distanceYds ?? 0) - (a.distanceYds ?? 0);

  const driverCarryYds = plaus(equipment.driver?.distanceYds);

  const woods = inCategory(['fairway', 'wood'])
    .filter((e) => plaus(e.distanceYds) !== undefined)
    .sort(byDistanceDesc);
  const hybrids = inCategory(['hybrid', 'rescue', 'utility'])
    .filter((e) => plaus(e.distanceYds) !== undefined)
    .sort(byDistanceDesc);

  let topSlotCarryYds = plaus(woods[0]?.distanceYds);
  const midPool = [...woods.slice(1), ...hybrids].sort(byDistanceDesc);
  let midCarryYds = plaus(midPool[0]?.distanceYds);

  // Longest iron: lowest iron number among iron-category entries. The label
  // needs a parseable number; the carry additionally needs a distance on
  // that entry. A set-style entry ("P790 4-PW") gives the label even when
  // it carries no per-club distance.
  const ironEntries = inCategory(['iron'])
    .map((e) => ({ n: parseIronNumber(e.name), dist: plaus(e.distanceYds) }))
    .filter((e): e is { n: number; dist: number | undefined } => e.n !== undefined)
    .sort((a, b) => a.n - b.n);
  const longestEntry = ironEntries[0];
  const longestIron =
    longestEntry && longestEntry.n >= 3 && longestEntry.n <= 7
      ? (`${longestEntry.n}-iron` as KnownCarries['longestIron'])
      : undefined;
  let longestIronCarryYds = longestEntry?.dist;

  // Ordering guard, top-down: each anchor must sit below every populated
  // anchor above it. Violations drop the LOWER-priority value.
  if (driverCarryYds !== undefined && topSlotCarryYds !== undefined && topSlotCarryYds >= driverCarryYds) {
    topSlotCarryYds = undefined;
  }
  const aboveMid = topSlotCarryYds ?? driverCarryYds;
  if (aboveMid !== undefined && midCarryYds !== undefined && midCarryYds >= aboveMid) {
    midCarryYds = undefined;
  }
  const aboveIron = midCarryYds ?? topSlotCarryYds ?? driverCarryYds;
  if (aboveIron !== undefined && longestIronCarryYds !== undefined && longestIronCarryYds >= aboveIron) {
    longestIronCarryYds = undefined;
  }

  const kc: KnownCarries = {
    driverCarryYds,
    topSlotCarryYds,
    midCarryYds,
    longestIron,
    longestIronCarryYds,
  };
  return Object.values(kc).some((v) => v !== undefined) ? kc : undefined;
}

export function buildGrintPrefill(args: {
  /**
   * Pass the full /v4/users/current data block — extractHandicapIndex
   * handles both the legacy scalar shape (per docs example) and the real
   * array-of-handicap-records shape (per sandbox response).
   */
  profile: {
    handicap_index?: number | string | null;
    handicap?: number | string | null | unknown[];
  };
  equipment: NormalisedGrintEquipment | null;
  rounds: NormalisedRound[];
  headsDb: { heads: Pick<HeadEntry, 'id' | 'brand' | 'model'>[] };
}): GrintPrefill {
  const { profile, equipment, rounds, headsDb } = args;

  // Try the array-shape parser first (production reality), fall back to
  // the scalar `handicap_index` field if Grint ever changes the shape.
  const handicapDetail = extractHandicap(profile.handicap) ?? undefined;
  const handicapIndexRaw =
    handicapDetail?.index ?? numOrNull(profile.handicap_index) ?? null;
  const handicap = bucketHandicap(handicapIndexRaw) ?? undefined;
  const dexterity = mapDexterity(equipment?.hand) ?? undefined;
  const driverMatch = matchDriverFromBag(equipment?.driver, headsDb);
  const signals = analyseRoundHistory(rounds, handicapIndexRaw);

  // Don't lose an unmatched driver. If the bag has a driver we
  // couldn't map to the catalog (e.g. an older Titleist TS2), still surface
  // its raw brand+model so the UI can say "you currently play a Titleist TS2"
  // instead of showing nothing.
  const rawDriver = equipment?.driver;
  const unmatchedDriverName =
    !driverMatch && rawDriver?.brand && rawDriver?.model
      ? `${rawDriver.brand} ${rawDriver.model}`.trim()
      : undefined;

  return {
    handicap,
    handicapIndexRaw,
    handicapDetail,
    dexterity,
    currentDriver: driverMatch?.displayName ?? unmatchedDriverName,
    currentDriverId: driverMatch?.source === 'current' ? driverMatch.id : undefined,
    currentDriverConfidence: driverMatch?.confidence,
    currentDriverMatched: driverMatch ? true : unmatchedDriverName ? false : undefined,
    currentDriverDistanceYds: equipment?.driver?.distanceYds,
    currentLoftDeg: equipment?.driver?.loftDeg,
    currentShaftFlex: equipment?.driver?.flex,
    currentShaftModel: equipment?.driver?.shaftModel,
    currentLengthIn: equipment?.driver?.lengthIn,
    currentLieDeg: equipment?.driver?.lieDeg,
    bag: equipment?.fullList ?? [],
    knownCarries: mapGrintToKnownCarries(equipment),
    signals,
    rationaleSnippet: buildRationaleSnippet({
      handicapIndexRaw,
      handicapDetail,
      driverMatch,
      unmatchedDriverName,
      driverDistance: equipment?.driver?.distanceYds,
      driverLoft: equipment?.driver?.loftDeg,
      driverFlex: equipment?.driver?.flex,
      driverShaftModel: equipment?.driver?.shaftModel,
      signals,
    }),
  };
}

function buildRationaleSnippet(args: {
  handicapIndexRaw: number | null;
  handicapDetail?: NormalisedHandicap;
  driverMatch: DriverMatch | null;
  unmatchedDriverName?: string;
  driverDistance?: number;
  driverLoft?: number;
  driverFlex?: string;
  driverShaftModel?: string;
  signals: RoundHistorySignals;
}): string {
  const {
    handicapIndexRaw,
    handicapDetail,
    driverMatch,
    unmatchedDriverName,
    driverDistance,
    driverLoft,
    driverFlex,
    driverShaftModel,
    signals,
  } = args;
  const parts: string[] = [];

  if (handicapIndexRaw !== null) {
    const verifiedLabel = handicapDetail?.isValid
      ? `verified ${handicapDetail.convention ?? 'WHS'} handicap`
      : 'handicap';
    parts.push(`Player's ${verifiedLabel} index is ${handicapIndexRaw.toFixed(1)} (from TheGrint).`);
    if (
      handicapDetail?.lowestHandicap !== undefined &&
      handicapDetail.lowestHandicap !== null &&
      handicapIndexRaw - handicapDetail.lowestHandicap > 1.5
    ) {
      parts.push(
        `Career-best index was ${handicapDetail.lowestHandicap.toFixed(
          1
        )} — they've shown the ability to play meaningfully better than where they sit today.`
      );
    }
  }

  if (driverMatch || unmatchedDriverName) {
    const driverDetails: string[] = [];
    if (driverLoft !== undefined) driverDetails.push(`${driverLoft}° loft`);
    if (driverFlex) driverDetails.push(`${driverFlex} flex`);
    if (driverShaftModel) driverDetails.push(`${driverShaftModel} shaft`);
    if (driverDistance !== undefined) driverDetails.push(`reports ~${driverDistance} yards`);
    const suffix = driverDetails.length > 0 ? ` (${driverDetails.join(', ')})` : '';
    const name = driverMatch ? driverMatch.displayName : unmatchedDriverName;
    // For an unmatched driver, note it's an older/non-catalog model so the
    // LLM frames it as "upgrading from" rather than a current recommendation.
    const note = driverMatch ? '' : ' (older model, not in our current lineup)';
    parts.push(`Currently playing: ${name}${note}${suffix}.`);
  }
  if (signals.fullRoundCount >= 3) {
    // Only include per-hole stats if they look entered. Grint returns 0
    // (not null) for fairway/GIR/OB when the user logs total scores only,
    // so surfacing "0% fairways" to the LLM would generate misleading
    // "you can't hit a fairway" rationale text. Score average is always
    // safe — it's directly entered by every round.
    const stat: string[] = [];
    if (signals.avgScore !== null) stat.push(`avg score ${signals.avgScore.toFixed(1)}`);
    const fairwayLooksEntered =
      signals.avgFairwayPct !== null && signals.avgFairwayPct > 0;
    const girLooksEntered = signals.avgGirPct !== null && signals.avgGirPct > 0;
    if (fairwayLooksEntered)
      stat.push(`fairways ${Math.round(signals.avgFairwayPct as number)}%`);
    if (girLooksEntered) stat.push(`GIR ${Math.round(signals.avgGirPct as number)}%`);
    parts.push(`Last ${signals.fullRoundCount} full rounds: ${stat.join(', ')}.`);

    if (signals.trend !== 'unknown' && signals.trend !== 'stable') {
      parts.push(
        signals.trend === 'improving'
          ? 'Handicap trending down — player is in active improvement mode.'
          : 'Handicap trending up over recent rounds.'
      );
    }
    // Driving-accuracy trajectory (recent tracked rounds vs prior).
    if (signals.fairwayTrend === 'improving' && fairwayLooksEntered) {
      parts.push('Driving accuracy is trending up over recent rounds.');
    } else if (signals.fairwayTrend === 'declining' && fairwayLooksEntered) {
      parts.push('Driving accuracy has slipped recently — a more forgiving setup may help.');
    }
    // Scoring trajectory.
    if (signals.scoreTrend === 'improving') {
      parts.push('Scoring is trending lower (improving).');
    } else if (signals.scoreTrend === 'declining') {
      parts.push('Scoring has been climbing recently.');
    }
    if (signals.consistency === 'erratic') {
      parts.push('Round-to-round variance is high — bias toward forgiveness.');
    }
    // Fairway commentary must key off the ACTUAL fairway value, not the
    // forgiveness tier — the tier can be 'medium' purely from erratic scoring
    // while fairways are excellent (e.g. 75%), which would otherwise print a
    // contradictory "below-average fairways" note.
    if (fairwayLooksEntered && (signals.avgFairwayPct as number) < 40) {
      parts.push('Low fairway hit rate — strongly favor max-forgiveness or draw-bias families.');
    } else if (fairwayLooksEntered && (signals.avgFairwayPct as number) < 55) {
      parts.push('Below-average fairway accuracy — lean toward forgiveness.');
    }
    // Flag a thin tracked sample so the LLM hedges rather than over-asserts.
    if (signals.trackedRoundCount > 0 && signals.trackedRoundCount < 4) {
      parts.push(
        `Note: based on only ${signals.trackedRoundCount} stat-tracked round${
          signals.trackedRoundCount === 1 ? '' : 's'
        } — weight these on-course tendencies lightly.`
      );
    }

    if (signals.typicalTees && signals.typicalTeesPct && signals.typicalTeesPct >= 60) {
      const teeContext =
        signals.teeDistanceProfile === 'tips' || signals.teeDistanceProfile === 'back'
          ? 'plays from back tees, so distance is a meaningful component of the recommendation'
          : signals.teeDistanceProfile === 'forward'
          ? 'plays forward tees, so prioritize launch and accuracy over raw distance'
          : `typically plays from ${signals.typicalTees} tees`;
      parts.push(`Player ${teeContext}.`);
    }
  }

  return parts.join(' ');
}
