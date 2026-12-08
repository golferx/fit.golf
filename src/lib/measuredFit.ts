/**
 * Measured launch-monitor fitting — intake + analysis.
 *
 * Goal: ingest REAL per-head LM sessions (Trackman / GCQuad / Foresight) where a
 * player tested several heads/shafts, normalise them, and produce a nuanced,
 * confidence-weighted read of which heads fit best and WHY — distance vs control
 * vs spin-fit — rather than collapsing to a single hard rule. This is the
 * foundation for getting smarter every time another real fitting comes in.
 *
 * Design choices that matter:
 *  - No hard "low-spin gate." We score each head on several axes and surface the
 *    trade-offs (e.g. a low-spin head wins distance while a mid head wins
 *    dispersion — both legitimately "top," different classes).
 *  - Speed-normalised distance (yds per mph ball speed) removes the session-to-
 *    session speed drift that confounds raw-total comparisons.
 *  - Confidence = f(shot count, dispersion). Low-confidence sessions get
 *    down-weighted so we lean on priors when the measured signal is thin.
 */

import { approachFit, type ClubClass, type ApproachFit } from './clubModels';
import { launchTarget, spinTarget, WINDOW } from './fittingEngine';

export interface MeasuredShot {
  clubSpeed: number;
  ballSpeed: number;
  smash: number;
  carry: number;
  total: number;
  spin: number;
  launchAngle: number;
  attackAngle?: number;
  clubPath?: number;
  faceAngle?: number;
  /** Descent (landing) angle, degrees — the deciding metric for an approach
   *  club's green-holding. Carried so it survives into the learning log. */
  landingAngleDeg?: number;
  /** Apex height, feet. */
  apexFt?: number;
}

export type SpinClass = 'low' | 'mid' | 'max' | 'mini' | 'unknown';

/** A head/shaft tested in a session. Provide raw `shots`, or a pre-aggregated
 *  `summary` (many LM reports give you averages + a consistency/SD row). */
export interface MeasuredHeadSession {
  tag: string;
  headId?: string;
  spinClass?: SpinClass;
  /** Fitting class — routes this head to the driver window or the approach
   *  (green-holding) window. */
  clubClass?: ClubClass;
  shaftTag?: string;
  loft?: number;
  isGamer?: boolean;
  shots?: MeasuredShot[];
  summary?: { n: number; avg: MeasuredShot; sd?: Partial<DispersionSD> };
}

export interface MeasuredFitting {
  player?: string;
  date?: string;
  source?: string;
  hand?: 'RH' | 'LH';
  heads: MeasuredHeadSession[];
}

export interface DispersionSD {
  ballSpeed: number;
  total: number;
  carry: number;
  spin: number;
  launchAngle: number;
}

export interface Aggregated {
  n: number;
  avg: MeasuredShot;
  sd: DispersionSD;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

export function aggregate(h: MeasuredHeadSession): Aggregated {
  if (h.summary) {
    const z: DispersionSD = { ballSpeed: 0, total: 0, carry: 0, spin: 0, launchAngle: 0 };
    return { n: h.summary.n, avg: h.summary.avg, sd: { ...z, ...h.summary.sd } };
  }
  const shots = h.shots ?? [];
  const pick = (k: keyof MeasuredShot) =>
    shots.map((s) => s[k]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avg: MeasuredShot = {
    clubSpeed: mean(pick('clubSpeed')),
    ballSpeed: mean(pick('ballSpeed')),
    smash: mean(pick('smash')),
    carry: mean(pick('carry')),
    total: mean(pick('total')),
    spin: mean(pick('spin')),
    launchAngle: mean(pick('launchAngle')),
    attackAngle: mean(pick('attackAngle')),
  };
  return {
    n: shots.length,
    avg,
    sd: {
      ballSpeed: sd(pick('ballSpeed')),
      total: sd(pick('total')),
      carry: sd(pick('carry')),
      spin: sd(pick('spin')),
      launchAngle: sd(pick('launchAngle')),
    },
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/**
 * Learned corrections to the optimal-window model, derived from accumulated real
 * fittings. `spinOffset`/`launchOffset` are the mean residual between
 * what actually won and what the base model predicted; `confidence` (0..1) grows
 * with the number of observations so a handful of early fittings barely move the
 * window and a mature dataset moves it fully. Applied as offset × confidence.
 */
export interface FitPriors {
  spinOffset: number; // rpm
  launchOffset: number; // deg
  confidence: number; // 0..1
}

/**
 * The driver spin and launch a measured session is judged against: the same
 * targets the driver fit uses (WINDOW in fittingEngine.ts), by ball speed and
 * attack angle, ± 300 rpm and ± 1.5°. `priors` is the learned offset ×
 * confidence from the observation log, so learning measures and moves one
 * model, not two.
 */
export function optimalSpin(ballSpeed: number, attackAngle = 0, priors?: FitPriors): { lo: number; hi: number; mid: number } {
  void ballSpeed; // the best driver spin follows attack angle, not ball speed
  const adj = priors ? priors.spinOffset * priors.confidence : 0;
  const mid = clamp(spinTarget(attackAngle) + adj, 1700, 3400);
  return { lo: Math.round(mid - WINDOW.spinHalf), hi: Math.round(mid + WINDOW.spinHalf), mid: Math.round(mid) };
}

export function optimalLaunch(ballSpeed: number, attackAngle = 0, priors?: FitPriors): { lo: number; hi: number; mid: number } {
  const adj = priors ? priors.launchOffset * priors.confidence : 0;
  // Ball speed is measured here, so club speed is not needed.
  const mid = clamp(launchTarget(0, attackAngle, ballSpeed) + adj, 7, 20);
  return { lo: +(mid - WINDOW.launchHalf).toFixed(1), hi: +(mid + WINDOW.launchHalf).toFixed(1), mid: +mid.toFixed(1) };
}

/** Speed-normalised distance: total yards per mph of ball speed. Removes the
 *  session-to-session speed drift that makes raw totals misleading. */
export function efficiency(agg: Aggregated): number {
  return agg.avg.ballSpeed > 0 ? +(agg.avg.total / agg.avg.ballSpeed).toFixed(3) : 0;
}

/** 0..1: trust the measured signal more with more shots and tighter dispersion. */
export function confidence(agg: Aggregated): number {
  const nFactor = Math.min(1, agg.n / 8);
  const ref = agg.avg.ballSpeed * 0.04 + 2; // ~tight bar for ball-speed SD
  const tight = 1 / (1 + agg.sd.ballSpeed / Math.max(1, ref));
  return +(nFactor * tight).toFixed(3);
}

export interface HeadScore {
  tag: string;
  spinClass?: SpinClass;
  n: number;
  confidence: number;
  avg: MeasuredShot;
  totalYds: number;
  efficiency: number; // yds per mph ball speed
  spinFit: number; // 0..1, 1 = dead-centre of optimal window
  control: number; // 0..1, 1 = very tight dispersion
  strike: number; // 0..1, smash vs ~1.48 ceiling
  vsGamer?: { total: number; spin: number; ballSpeed: number; effGap: number };
  notes: string[];
}

export function scoreHead(h: MeasuredHeadSession, gamer?: Aggregated, priors?: FitPriors): HeadScore {
  const agg = aggregate(h);
  const { avg } = agg;
  const opt = optimalSpin(avg.ballSpeed, avg.attackAngle ?? 0, priors);
  const spinFit = +(1 - Math.min(1, Math.abs(avg.spin - opt.mid) / 1500)).toFixed(3);
  const control = +(1 / (1 + agg.sd.total / 20 + agg.sd.spin / 800)).toFixed(3);
  const strike = +Math.min(1, avg.smash / 1.48).toFixed(3);
  const eff = efficiency(agg);

  const notes: string[] = [];
  if (avg.spin > opt.hi) notes.push(`spin ${Math.round(avg.spin)} is ${Math.round(avg.spin - opt.hi)} over the ${opt.lo}–${opt.hi} window`);
  else if (avg.spin < opt.lo) notes.push(`spin ${Math.round(avg.spin)} is below window — may cost carry`);
  else notes.push(`spin ${Math.round(avg.spin)} sits in the optimal window`);

  const vsGamer = gamer
    ? {
        total: +(avg.total - gamer.avg.total).toFixed(1),
        spin: Math.round(avg.spin - gamer.avg.spin),
        ballSpeed: +(avg.ballSpeed - gamer.avg.ballSpeed).toFixed(1),
        effGap: +(eff - efficiency(gamer)).toFixed(3),
      }
    : undefined;

  return {
    tag: h.tag,
    spinClass: h.spinClass,
    n: agg.n,
    confidence: confidence(agg),
    avg,
    totalYds: +avg.total.toFixed(1),
    efficiency: eff,
    spinFit,
    control,
    strike,
    vsGamer,
    notes,
  };
}

// ─── Approach-club analysis (fairway wood / hybrid / iron for a gap or approach) ──
//
// A driver is fit for distance; an approach club is fit for GREEN-HOLDING. This
// analyzer ranks candidates the way a fitter actually does: among the ones that
// hold a green (descent in-window), take the one that carries farthest / best
// centres the gap — and it flags the runners that "win" on total by rolling out.

export interface ApproachHeadScore {
  tag: string;
  clubClass: ClubClass;
  n: number;
  carryYds: number;
  totalYds: number;
  landingAngleDeg?: number;
  apexFt?: number;
  fit: ApproachFit; // green-holding score + descent-in-window + notes
  isGamer?: boolean;
  /** Carry gained vs the gamer (the club being replaced), yards. */
  carryVsGamer?: number;
}

export interface ApproachReadout {
  gamerTag?: string;
  /** Best green-holder that also gains carry — the fitter's pick. */
  recommended?: ApproachHeadScore;
  /** Longest club that STILL holds a green (descent in-window). */
  bestHolder?: ApproachHeadScore;
  scores: ApproachHeadScore[];
  runners: string[]; // tags that carry well but won't hold (shallow descent)
  narrative: string[];
}

export function analyzeApproachFitting(
  f: MeasuredFitting,
  learnedByClass?: Partial<Record<ClubClass, { spinShift: number; launchShift: number }>>
): ApproachReadout {
  const scores: ApproachHeadScore[] = f.heads.map((h) => {
    const agg = aggregate(h);
    const { avg } = agg;
    const clubClass = h.clubClass ?? 'unknown';
    return {
      tag: h.tag,
      clubClass,
      n: agg.n,
      carryYds: +avg.carry.toFixed(1),
      totalYds: +avg.total.toFixed(1),
      landingAngleDeg: avg.landingAngleDeg,
      apexFt: avg.apexFt,
      fit: approachFit(clubClass, { landingAngleDeg: avg.landingAngleDeg, spinRpm: avg.spin, launchDeg: avg.launchAngle }, learnedByClass?.[clubClass]),
      isGamer: h.isGamer,
    };
  });

  const gamer = scores.find((s) => s.isGamer);
  for (const s of scores) if (gamer && !s.isGamer) s.carryVsGamer = +(s.carryYds - gamer.carryYds).toFixed(1);

  const candidates = scores.filter((s) => !s.isGamer);
  const holders = candidates.filter((s) => s.fit.descentInWindow === true);
  const byCarry = (arr: ApproachHeadScore[]) => [...arr].sort((a, b) => b.carryYds - a.carryYds);

  // Longest club that still holds a green.
  const bestHolder = byCarry(holders)[0];
  // Recommended: the best green-holder that ALSO adds carry over the club it
  // replaces (a fitting is about improving on the gamer, not just holding).
  const recommended = byCarry(holders.filter((s) => (s.carryVsGamer ?? 0) > 0))[0] ?? bestHolder;
  // Runners: carry in the pack but won't hold (shallow descent) — the trap.
  const runners = candidates
    .filter((s) => s.fit.descentInWindow === false && s.landingAngleDeg !== undefined && s.landingAngleDeg < 38)
    .map((s) => s.tag);

  const narrative: string[] = [];
  if (gamer) narrative.push(`Replacing ${gamer.tag}: ${gamer.carryYds} yd carry, ${gamer.landingAngleDeg ?? '?'}° descent — the club to beat.`);
  if (recommended) {
    const g = recommended.carryVsGamer;
    narrative.push(
      `Pick: ${recommended.tag} — ${recommended.carryYds} yd carry` +
        (g !== undefined ? ` (${g >= 0 ? '+' : ''}${g} vs gamer)` : '') +
        `, ${recommended.landingAngleDeg ?? '?'}° descent (holds). Longest option that still stops on a green.`
    );
  }
  if (runners.length) narrative.push(`Runners (win on total by rolling out, won't hold): ${runners.join(', ')}.`);
  if (!holders.length) narrative.push('No candidate held a green in-window — none has enough descent for an approach.');

  return { gamerTag: gamer?.tag, recommended, bestHolder, scores, runners, narrative };
}

export interface FittingReadout {
  gamerTag?: string;
  gamer?: HeadScore;
  scores: HeadScore[];
  best: { distance?: HeadScore; efficiency?: HeadScore; control?: HeadScore; spinFit?: HeadScore };
  narrative: string[];
}

/** Confidence-weighted ranking helpers. Distance stays readable but noisy
 *  sessions are nudged down; control/spin folded with confidence too. */
const wDistance = (s: HeadScore) => s.totalYds * (0.7 + 0.3 * s.confidence);
const wEfficiency = (s: HeadScore) => s.efficiency * (0.7 + 0.3 * s.confidence);
const wControl = (s: HeadScore) => s.control * (0.5 + 0.5 * s.confidence);

export function analyzeFitting(f: MeasuredFitting, priors?: FitPriors): FittingReadout {
  const gamerH = f.heads.find((h) => h.isGamer);
  const gamerAgg = gamerH ? aggregate(gamerH) : undefined;
  const gamer = gamerH ? scoreHead(gamerH, undefined, priors) : undefined;
  const scores = f.heads.filter((h) => !h.isGamer).map((h) => scoreHead(h, gamerAgg, priors));

  const top = (arr: HeadScore[], w: (s: HeadScore) => number) =>
    arr.length ? [...arr].sort((a, b) => w(b) - w(a))[0] : undefined;

  const best = {
    distance: top(scores, wDistance),
    efficiency: top(scores, wEfficiency),
    control: top(scores, wControl),
    spinFit: top(scores, (s) => s.spinFit * (0.6 + 0.4 * s.confidence)),
  };

  const narrative: string[] = [];
  if (gamer) {
    narrative.push(
      `Current gamer (${gamer.tag}): ${gamer.totalYds} yds total, ${Math.round(gamer.avg.spin)} spin, ` +
        `${gamer.efficiency} yds/mph efficiency — the baseline everything is measured against.`
    );
  }
  if (best.efficiency) {
    const e = best.efficiency;
    narrative.push(
      `Most efficient (speed-normalised): ${e.tag} [${e.spinClass}] at ${e.efficiency} yds/mph` +
        (e.vsGamer ? ` (${e.vsGamer.effGap >= 0 ? '+' : ''}${e.vsGamer.effGap} vs gamer)` : '') +
        ` — converts ball speed to distance best regardless of how hard that set was swung.`
    );
  }
  if (best.distance && best.control && best.distance.tag !== best.control.tag) {
    narrative.push(
      `The trade-off: ${best.distance.tag} [${best.distance.spinClass}] is longest (${best.distance.totalYds} yds), ` +
        `while ${best.control.tag} [${best.control.spinClass}] is tightest (control ${best.control.control}). ` +
        `Two different classes, both legitimately "top" — distance vs dispersion.`
    );
  }
  return { gamerTag: gamerH?.tag, gamer, scores, best, narrative };
}
