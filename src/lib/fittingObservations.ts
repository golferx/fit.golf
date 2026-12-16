/**
 * Fitting-observations log + learning aggregation (the learning loop).
 *
 * Every real measured fitting that comes in (owner-entered, or a user's imported
 * launch-monitor shootout that they've CONSENTED to share) is appended here as an
 * anonymised, structured observation. Aggregating the log yields empirical
 * corrections (`LearnedPriors`) to the optimal spin/launch model in measuredFit —
 * confidence-weighted so a handful of early fittings barely move the window and a
 * mature dataset moves it fully. This is how the fitter gets smarter each time
 * another real fitting lands, instead of staying frozen on the seed heuristics.
 *
 * PRIVACY: observations are anonymised by construction — this module's stored
 * shape carries NO player name, email, or account id. User-sourced observations
 * are only ever written after an explicit opt-in (enforced at the intake API).
 *
 * KV layout (mirrors the contribution log):
 *   fitobs:seq            counter (INCR)
 *   fitobs:log:{seq}      observation JSON (immutable, append-only)
 */
import { optimalSpin, optimalLaunch, type MeasuredShot, type SpinClass, type FitPriors } from './measuredFit';
import { APPROACH_WINDOWS, type ClubClass } from './clubModels';
import { getKv } from '@/lib/kv';
import { getDescentTargets } from './fittingEngine';
import { gearOnlyTag } from './gearTag';

/** Shot dispersion (standard deviation) for a session — how tightly the head
 *  grouped. Lower = more consistent. Present when the report provides it. */
export interface ShotDispersion {
  ballSpeed?: number;
  carry?: number;
  total?: number;
  spin?: number;
  launchAngle?: number;
}

/** One head/shaft the player tested, reduced to session-average numbers. */
export interface ObservedHead {
  /** Equipment label (e.g. "Qi10 LS 9°"). Reduced to equipment words before
   *  storage (gearOnlyTag), so a name typed into the tag isn't kept. */
  tag: string;
  spinClass?: SpinClass;
  n: number;
  avg: MeasuredShot;
  isGamer?: boolean;
  /** Fitting class (driver / fairway-wood / hybrid / iron). Drives WHICH model
   *  this head is learned against — a wood must never be scored on the driver
   *  window. Absent on legacy observations logged before classes existed. */
  clubClass?: ClubClass;
  /** Playing length in inches, when the report records it. Captured so analysis
   *  can surface when a shorter/longer shaft — not the head — explains the
   *  numbers (e.g. a sub-45" build trading speed for tighter dispersion). */
  lengthIn?: number;
  /** The head this fitting SELECTED (its outcome). Distinct from isGamer (the
   *  player's CURRENT club); the reason lives in the observation's fittingGoal. */
  chosen?: boolean;
  /** Session dispersion (SD) when the report provides it — pairs with lengthIn
   *  to learn how shaft length affects consistency. */
  sd?: ShotDispersion;
}

export type ObservationSource = 'owner' | 'user-link' | 'user-csv' | 'user-pdf';

/** An anonymised measured fitting. No player identity by construction. */
export interface FittingObservation {
  seq: number;
  at: string; // ISO timestamp
  source: ObservationSource;
  provider?: string; // 'trackman' etc.
  hand?: 'RH' | 'LH';
  /** What the fitting optimized for + why the winner was chosen, e.g. "driver:
   *  max carry with tighter dispersion" or "wedge: height + spin". Free-text
   *  context for a future length/selection model. */
  fittingGoal?: string;
  heads: ObservedHead[];
}

/** Learned corrections + the metadata that explains how much to trust them. */
/** Learned spin/launch offsets for one slice (a class, or a speed band within
 *  a class), with the confidence that scales how much of it to apply. */
export interface BandPriors {
  n: number;      // qualifying fittings in this slice
  effN: number;   // trust-weighted sample size
  confidence: number; // min(1, effN / fullAt)
  spinOffset: number;   // rpm
  launchOffset: number; // deg
  /** Driver descent (landing angle) offset, from winners whose report had one. */
  descentOffset: number; // deg
  /** Confidence for descentOffset alone: min(1, its own effN / fullAt). */
  descentConfidence: number;
}
export interface ClassPriors extends BandPriors {
  /** Same offsets split by swing-speed band (segmentation). */
  bySpeedBand: Record<string, BandPriors>;
}
/** Mean session dispersion (SD) by playing-length bucket — lower = tighter.
 *  Lets us learn whether shorter builds group more consistently. */
export interface LengthConsistency {
  byBucket: Partial<Record<'short' | 'standard' | 'long', { n: number; spinSd: number; carrySd: number }>>;
}
/** How the CHOSEN head differs from the field it beat — on performance traits
 *  fitters actually trade on. Deliberately NOT brand, to avoid learning a
 *  popularity bias (which would break the neutrality promise). */
export interface SelectionTendency {
  n: number; // fittings that recorded a chosen head
  spinVsField: number;      // rpm: chosen − field mean
  launchVsField: number;    // deg
  lengthVsFieldIn: number;  // inches
}

export interface LearnedPriors extends FitPriors {
  nObservations: number;
  /** DRIVER fittings usable as a data point (≥2 driver heads with valid speed). */
  nOptima: number;
  /** Heads observed per club class — what the corpus actually contains. */
  byClubClass: Record<string, number>;
  /** Per-club-class learned offsets: driver via the distance model, fw/hybrid/
   *  iron via the approach windows. Wedge/unknown are counted but not offset. */
  byClass: Partial<Record<ClubClass, ClassPriors>>;
  /** Driver offsets split by swing-speed band (mirrors byClass.driver.bySpeedBand;
   *  surfaced at top level for the recommend engine to consume per band). */
  bySpeedBand: Record<string, BandPriors>;
  lengthConsistency: LengthConsistency;
  selection: SelectionTendency;
  updatedAt: string;
}

const SEQ_KEY = 'fitobs:seq';
const logKey = (seq: number) => `fitobs:log:${seq}`;
const CHUNK = 256;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Append an anonymised observation. Returns the stored record, or null on
 *  failure (never throws — a lost observation must not break the user's flow). */
export async function appendObservation(
  obs: Omit<FittingObservation, 'seq' | 'at'> & { at?: string }
): Promise<FittingObservation | null> {
  try {
    const kv = await getKv();
    const seq = await kv.incr(SEQ_KEY);
    const stored: FittingObservation = {
      source: obs.source,
      provider: obs.provider,
      hand: obs.hand,
      fittingGoal: obs.fittingGoal,
      // Defensive re-projection: copy ONLY the known anonymous fields off each
      // head, so nothing extra a caller passed can ride into storage.
      heads: obs.heads.map((h) => ({
        // Equipment words only: names or notes in a typed tag are dropped.
        tag: gearOnlyTag(h.tag),
        spinClass: h.spinClass,
        n: h.n,
        avg: h.avg,
        isGamer: h.isGamer,
        clubClass: h.clubClass,
        lengthIn: h.lengthIn,
        chosen: h.chosen,
        sd: h.sd,
      })),
      seq,
      at: obs.at ?? new Date().toISOString(),
    };
    await kv.set(logKey(seq), JSON.stringify(stored));
    return stored;
  } catch (err) {
    console.error('appendObservation failed', err);
    return null;
  }
}

/** Read the whole observation log (chunked mget). Empty on any failure. */
export async function getAllObservations(): Promise<FittingObservation[]> {
  try {
    const kv = await getKv();
    const seq = (await kv.get<number>(SEQ_KEY)) ?? 0;
    if (seq <= 0) return [];
    const out: FittingObservation[] = [];
    for (let start = 1; start <= seq; start += CHUNK) {
      const keys: string[] = [];
      for (let i = start; i < start + CHUNK && i <= seq; i++) keys.push(logKey(i));
      const raw = await kv.mget<(string | FittingObservation | null)[]>(...keys);
      for (const r of raw) {
        if (!r) continue;
        out.push(typeof r === 'string' ? (JSON.parse(r) as FittingObservation) : r);
      }
    }
    return out;
  } catch (err) {
    console.error('getAllObservations failed', err);
    return [];
  }
}

/**
 * Turn the observation log into confidence-weighted corrections to the optimal
 * spin/launch model. For each fitting with ≥2 heads we take the winner (best
 * speed-normalised distance) as the empirical "what actually worked," and record
 * how far its spin/launch sat from what the BASE model predicted. The mean
 * residual is the offset; confidence ramps with the number of data points so the
 * correction is gentle until real evidence accumulates.
 *
 * Pure — pass the log in (the caller reads it from KV), so it's trivially testable.
 */
/** Trust weight per source. LLM-parsed PDF extraction is error-prone vs the
 *  structured link API, so a PDF fitting counts less toward the priors (by
 *  direction). Weights the residual mean AND the effective sample size. */
const SOURCE_WEIGHT: Record<ObservationSource, number> = {
  owner: 1,
  'user-link': 1,
  'user-csv': 1,
  'user-pdf': 0.4,
};

const SPEED_BANDS = ['105plus', '97to104', '84to96', 'under84'] as const;
function speedBandOf(clubSpeedMph: number): string {
  if (clubSpeedMph >= 105) return '105plus';
  if (clubSpeedMph >= 97) return '97to104';
  if (clubSpeedMph >= 84) return '84to96';
  return 'under84';
}
function lengthBucketOf(lenIn: number): 'short' | 'standard' | 'long' {
  if (lenIn < 45) return 'short';
  if (lenIn <= 45.75) return 'standard';
  return 'long';
}
/** Byte-identical observations (same heads + numbers) are duplicates — keep the
 *  first, drop the rest, so a report logged N times doesn't count as N fittings
 *  (which would fake up confidence). Transparent + non-destructive: the log is
 *  untouched; only the aggregation dedupes. */
function dedupeObservations(obs: FittingObservation[]): FittingObservation[] {
  const seen = new Set<string>();
  const out: FittingObservation[] = [];
  for (const o of obs) {
    const fp = JSON.stringify(o.heads.map((h) => [h.tag, h.n, h.avg]));
    if (seen.has(fp)) continue;
    seen.add(fp);
    out.push(o);
  }
  return out;
}
const wmean = (arr: { r: number; w: number }[]) => {
  const tw = arr.reduce((a, x) => a + x.w, 0);
  return tw ? arr.reduce((a, x) => a + x.r * x.w, 0) / tw : 0;
};
/** The spin/launch target a class is fit toward: the driver distance model, or
 *  the approach-window midpoints for fw/hybrid/iron. null for wedge/unknown. */
function classTarget(cc: ClubClass, h: ObservedHead): { spin: number; launch: number } | null {
  if (cc === 'driver') {
    return {
      spin: optimalSpin(h.avg.ballSpeed, h.avg.attackAngle ?? 0).mid,
      launch: optimalLaunch(h.avg.ballSpeed, h.avg.attackAngle ?? 0).mid,
    };
  }
  if (cc === 'fairway-wood' || cc === 'hybrid' || cc === 'iron') {
    const w = APPROACH_WINDOWS[cc];
    return { spin: (w.spinRpm[0] + w.spinRpm[1]) / 2, launch: (w.launchDeg[0] + w.launchDeg[1]) / 2 };
  }
  return null; // wedge / unknown — counted, but no offset model yet
}
/** The head a fitting learns from: the CHOSEN head when recorded (learn what was
 *  actually picked), else the empirical winner — best distance-efficiency for a
 *  driver, best carry for an approach club. */
function pickWinner(heads: ObservedHead[], cc: ClubClass): ObservedHead {
  const chosen = heads.find((h) => h.chosen);
  if (chosen) return chosen;
  if (cc === 'driver') {
    return heads.reduce((a, b) => (b.avg.total / b.avg.ballSpeed > a.avg.total / a.avg.ballSpeed ? b : a));
  }
  return heads.reduce((a, b) => ((b.avg.carry ?? 0) > (a.avg.carry ?? 0) ? b : a));
}

/** Hard limits on how far learned data can move the spin and launch targets,
 *  however much of it there is. A bad batch of data can shift a window by at
 *  most this much; anything bigger needs a deliberate change to the base model. */
export const MAX_LEARNED_SPIN_OFFSET = 300; // rpm
export const MAX_LEARNED_LAUNCH_OFFSET = 1.5; // degrees
export const MAX_LEARNED_DESCENT_OFFSET = 3; // degrees
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

type Resid = { spin: number; launch: number; descent?: number; w: number; band: string };
function buildPriors(rs: Resid[], fullAt: number): BandPriors {
  const effN = rs.reduce((a, x) => a + x.w, 0);
  const withDescent = rs.filter((x): x is Resid & { descent: number } => x.descent !== undefined);
  const descentEffN = withDescent.reduce((a, x) => a + x.w, 0);
  return {
    n: rs.length,
    effN: +effN.toFixed(2),
    confidence: +Math.min(1, effN / Math.max(1, fullAt)).toFixed(3),
    spinOffset: rs.length
      ? Math.round(clamp(wmean(rs.map((x) => ({ r: x.spin, w: x.w }))), MAX_LEARNED_SPIN_OFFSET))
      : 0,
    launchOffset: rs.length
      ? +clamp(wmean(rs.map((x) => ({ r: x.launch, w: x.w }))), MAX_LEARNED_LAUNCH_OFFSET).toFixed(2)
      : 0,
    descentOffset: withDescent.length
      ? +clamp(wmean(withDescent.map((x) => ({ r: x.descent, w: x.w }))), MAX_LEARNED_DESCENT_OFFSET).toFixed(2)
      : 0,
    descentConfidence: +Math.min(1, descentEffN / Math.max(1, fullAt)).toFixed(3),
  };
}

/**
 * Commercial-use cutoff (Privacy Policy + Terms). Observations received on or
 * after this moment may be used, in aggregated or derived form only, for
 * commercial products and licensed models. Earlier ones were contributed under
 * terms that didn't mention commercial use, so they are only for operating and
 * improving fit.golf. This is when the commercial wording first went live
 * (2026-09-01 13:30 PT); the policy text says September 1, 2026. `at` is when
 * we received the data, which is also when the golfer accepted the terms.
 *
 * aggregateLearning (below) powers fit.golf itself and uses every observation.
 * Anything commercial (an export, a benchmark, a model trained for licensing)
 * must filter with isCommercialUseEligible first. The crowd:cohort counters
 * carry no dates, so they stay in-product only.
 */
export const COMMERCIAL_USE_CUTOFF = '2026-09-01T20:30:00Z';

export function isCommercialUseEligible(o: Pick<FittingObservation, 'at'>): boolean {
  const t = Date.parse(o.at);
  return Number.isFinite(t) && t >= Date.parse(COMMERCIAL_USE_CUTOFF);
}

export function aggregateLearning(obsRaw: FittingObservation[], fullAt = 20): LearnedPriors {
  const obs = dedupeObservations(obsRaw);
  const byClubClass: Record<string, number> = {};
  for (const o of obs) for (const h of o.heads) {
    const k = h.clubClass ?? 'unknown';
    byClubClass[k] = (byClubClass[k] ?? 0) + 1;
  }

  // ── per-class (+ per-speed-band) offsets ────────────────────────────────────
  // A head with no class is a legacy driver-flow log → treated as driver.
  const perClass: Record<string, Resid[]> = {};
  for (const o of obs) {
    const w = SOURCE_WEIGHT[o.source] ?? 1;
    const classes = new Set(o.heads.map((h) => (h.clubClass ?? 'driver')));
    for (const cls of classes) {
      const cc = cls as ClubClass;
      const heads = o.heads.filter(
        (h) => (h.clubClass ?? 'driver') === cls && h.avg && h.avg.ballSpeed > 0 && h.avg.total > 0
      );
      if (heads.length < 2) continue;
      const winner = pickWinner(heads, cc);
      const tgt = classTarget(cc, winner);
      if (!tgt) continue;
      // Driver only: the winner's descent against the centre of the window
      // for its club speed.
      const d = winner.avg.landingAngleDeg;
      const dw = getDescentTargets(winner.avg.clubSpeed || 0);
      const descent = cc === 'driver' && typeof d === 'number' && d > 0 ? d - (dw.lo + dw.hi) / 2 : undefined;
      (perClass[cls] ||= []).push({
        spin: winner.avg.spin - tgt.spin,
        launch: winner.avg.launchAngle - tgt.launch,
        descent,
        w,
        // No club speed (a monitor without club markers): counted for the
        // class, but not filed under any speed band.
        band: winner.avg.clubSpeed > 0 ? speedBandOf(winner.avg.clubSpeed) : '',
      });
    }
  }
  const byClass: Partial<Record<ClubClass, ClassPriors>> = {};
  for (const [cls, rs] of Object.entries(perClass)) {
    const bySpeedBand: Record<string, BandPriors> = {};
    for (const band of SPEED_BANDS) {
      const br = rs.filter((x) => x.band === band);
      if (br.length) bySpeedBand[band] = buildPriors(br, fullAt);
    }
    byClass[cls as ClubClass] = { ...buildPriors(rs, fullAt), bySpeedBand };
  }
  const driver = byClass['driver'];

  // ── length ↔ consistency (descriptive) ──────────────────────────────────────
  const buckets: Record<string, { spinSd: number[]; carrySd: number[] }> = {};
  for (const o of obs) for (const h of o.heads) {
    if (h.lengthIn == null || !h.sd) continue;
    const b = lengthBucketOf(h.lengthIn);
    (buckets[b] ||= { spinSd: [], carrySd: [] });
    if (h.sd.spin != null) buckets[b].spinSd.push(h.sd.spin);
    if (h.sd.carry != null) buckets[b].carrySd.push(h.sd.carry);
  }
  const lengthConsistency: LengthConsistency = { byBucket: {} };
  for (const [b, v] of Object.entries(buckets)) {
    lengthConsistency.byBucket[b as 'short' | 'standard' | 'long'] = {
      n: Math.max(v.spinSd.length, v.carrySd.length),
      spinSd: +mean(v.spinSd).toFixed(0),
      carrySd: +mean(v.carrySd).toFixed(1),
    };
  }

  // ── selection tendency (chosen vs field, performance traits only) ────────────
  const selSpin: number[] = [], selLaunch: number[] = [], selLen: number[] = [];
  for (const o of obs) {
    const chosen = o.heads.find((h) => h.chosen);
    const field = o.heads.filter((h) => !h.chosen);
    if (!chosen || field.length === 0) continue;
    selSpin.push(chosen.avg.spin - mean(field.map((h) => h.avg.spin)));
    selLaunch.push(chosen.avg.launchAngle - mean(field.map((h) => h.avg.launchAngle)));
    const flen = field.map((h) => h.lengthIn).filter((x): x is number => x != null);
    if (chosen.lengthIn != null && flen.length) selLen.push(chosen.lengthIn - mean(flen));
  }
  const selection: SelectionTendency = {
    n: selSpin.length,
    spinVsField: selSpin.length ? Math.round(mean(selSpin)) : 0,
    launchVsField: selLaunch.length ? +mean(selLaunch).toFixed(2) : 0,
    lengthVsFieldIn: selLen.length ? +mean(selLen).toFixed(2) : 0,
  };

  return {
    nObservations: obs.length,
    nOptima: driver?.n ?? 0,
    spinOffset: driver?.spinOffset ?? 0,
    launchOffset: driver?.launchOffset ?? 0,
    confidence: driver?.confidence ?? 0,
    byClubClass,
    byClass,
    bySpeedBand: driver?.bySpeedBand ?? {},
    lengthConsistency,
    selection,
    updatedAt: new Date().toISOString(),
  };
}
