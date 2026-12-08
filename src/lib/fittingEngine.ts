import type { SwingProfile, HeadEntry, GolfBallEntry, GrintSignals } from './types';
import { sortByScoreNeutral } from './ties';

// ─── Speed band helpers ────────────────────────────────────────────────────────
/** Coarse speed groups for the learning log, tie keys and the attack-angle
 *  prior. The launch, spin, descent and apex windows don't step at these
 *  edges: they move continuously with speed and attack angle (WINDOW). */
export function getSpeedBand(mph: number): string {
  if (mph >= 105) return '105plus';
  if (mph >= 97) return '97to104';
  if (mph >= 84) return '84to96';
  return 'under84';
}

/**
 * fit.golf's shaft bands by driver club speed: where flex changes and where the
 * weight window steps. Our own edges, set where most published flex and
 * weight charts change (they disagree by a few mph; flex is not standardised
 * across makers). One table for flex and weight, so the two never step at
 * different speeds.
 */
export const SHAFT_SPEED_EDGES = [70, 85, 95, 105] as const;

export function speedToFlex(mph: number): string {
  if (mph >= 105) return 'X-Stiff';
  if (mph >= 95) return 'Stiff';
  if (mph >= 85) return 'Regular';
  if (mph >= 70) return 'Senior';
  return 'Ladies';
}

/** Total driving distance per mph of club speed, for golfers who don't know
 *  their speed. Amateurs average about 2.4–2.5 yd/mph; tour players about
 *  2.6. An estimate: callers flag the profile speedDerived=true. */
export const YARDS_PER_MPH = 2.45;

/**
 * Estimate club speed (mph) from typical TOTAL driver distance (yards),
 * clamped to the fitting range we support.
 */
export function estimateSpeedFromDistance(totalYards: number): number {
  if (!totalYards || totalYards <= 0) return 0;
  const mph = Math.round(totalYards / YARDS_PER_MPH);
  return Math.max(55, Math.min(130, mph));
}

/** Ball speed ÷ club speed for a typical amateur strike, used to go between
 *  the two when a report gives only one. */
export const TYPICAL_SMASH = 1.45;

// Flex bands ordered softest → firmest, with each band's lower speed bound.
const FLEX_ORDER = ['Ladies', 'Senior', 'Regular', 'Stiff', 'X-Stiff'];
const FLEX_BAND_FLOOR: Record<string, number> = {
  'X-Stiff': 105,
  'Stiff': 95,
  'Regular': 85,
  'Senior': 70,
  'Ladies': 0,
};

/**
 * Tempo-adjusted flex for players sitting on a band boundary.
 *
 * The raw speed→flex bands have hard cutoffs, but transition tempo changes
 * how much a player loads the shaft:
 *   - An AGGRESSIVE transition loads the shaft harder. A player within
 *     3 mph below the next-stiffer boundary plays like the band above, so
 *     we move them up one flex (e.g. 93 mph aggressive → Stiff, not Regular).
 *   - A SMOOTH transition loads it less. A player within 3 mph above their
 *     own band floor drops one flex (e.g. 96 mph smooth → Regular, not Stiff).
 * Players comfortably mid-band, or with moderate tempo, are unaffected.
 * The direction is common fitting practice; the 3 mph reach is our own rule.
 */
export function getEffectiveFlex(mph: number, tempo: string): string {
  const base = speedToFlex(mph);
  const idx = FLEX_ORDER.indexOf(base);
  const EDGE_MPH = 3;

  if (tempo === 'aggressive' && idx >= 0 && idx < FLEX_ORDER.length - 1) {
    const stifferFloor = FLEX_BAND_FLOOR[FLEX_ORDER[idx + 1]];
    const gap = stifferFloor - mph; // how far below the next boundary
    if (gap > 0 && gap <= EDGE_MPH) return FLEX_ORDER[idx + 1];
  }

  if (tempo === 'smooth' && idx > 0) {
    const ownFloor = FLEX_BAND_FLOOR[base];
    const above = mph - ownFloor; // how far above own floor
    if (above >= 0 && above <= EDGE_MPH) return FLEX_ORDER[idx - 1];
  }

  return base;
}

/**
 * Target shaft-weight window (grams) by driver club speed, on the same bands
 * as flex (SHAFT_SPEED_EDGES). Our own starting windows, set inside the range
 * published weight charts give at each speed. Tempo shifts it: an aggressive
 * transition 5 g heavier, a smooth one 5 g lighter. The direction is common
 * fitting practice; the 5 g is our own rule. The driver fit, the shaft tool
 * and the flex finder all use this one table.
 */
export function targetWeightWindow(speedMph: number, tempo: string): { lo: number; hi: number } {
  let lo: number;
  let hi: number;
  if (speedMph < 70) [lo, hi] = [40, 50];
  else if (speedMph < 85) [lo, hi] = [45, 58];
  else if (speedMph < 95) [lo, hi] = [55, 65];
  else if (speedMph < 105) [lo, hi] = [60, 72];
  else [lo, hi] = [65, 80];
  const shift = tempo === 'aggressive' ? 5 : tempo === 'smooth' ? -5 : 0;
  return { lo: lo + shift, hi: hi + shift };
}

// ─── The window: launch, spin, descent, apex ──────────────────────────────────
/**
 * fit.golf's own window numbers. The best launch and spin for a driver depend
 * on ball speed and attack angle together: launch-monitor optimisation data
 * agrees that each degree of upward attack angle raises the best launch by
 * about 0.5–0.7° and lowers the best spin by about 75–100 rpm, and that
 * faster ball speeds want a little less launch. Descent and apex follow club
 * speed. Each line is our own fit to that data, checked against tour averages
 * and robot carry tests (sources: docs/fitting/flight-windows.md); the width
 * of each window is our own call.
 */
export const WINDOW = {
  launchAt150Ball: 12.6, // degrees, at 150 mph ball speed and a level attack angle
  launchPerBallMph: -0.08, // degrees per mph of ball speed
  launchPerAoa: 0.65, // degrees per degree of attack angle
  launchHalf: 1.5, // degrees either side of the target
  spinLevel: 2600, // rpm at a level attack angle
  spinPerAoa: -80, // rpm per degree of attack angle
  spinHalf: 300, // rpm either side of the target
  descentAt95: 34, // degrees at 95 mph club speed
  descentPerMph: 0.15, // degrees per mph of club speed
  descentHalf: 2, // degrees either side
  apexAt115: 105, // feet at 115 mph club speed
  apexExponent: 1.65, // apex grows with club speed to this power
  apexHalf: 0.12, // ± share of the apex centre
};

const clampTo = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const ballSpeedFor = (clubMph: number, ballMph?: number) => (ballMph && ballMph > 0 ? ballMph : clubMph * TYPICAL_SMASH);

/** The best launch angle for this speed and attack angle (before any learned
 *  shift). Ball speed is measured when a report has it, else club speed × 1.45. */
export function launchTarget(clubMph: number, aoaDeg: number, ballMph?: number): number {
  const bs = ballSpeedFor(clubMph, ballMph);
  const t = WINDOW.launchAt150Ball + WINDOW.launchPerBallMph * (bs - 150) + WINDOW.launchPerAoa * clampTo(aoaDeg, -6, 8);
  return +clampTo(t, 7, 20).toFixed(1);
}

/** The best spin for this attack angle (before any learned shift). */
export function spinTarget(aoaDeg: number): number {
  const t = WINDOW.spinLevel + WINDOW.spinPerAoa * clampTo(aoaDeg, -6, 8);
  return Math.round(clampTo(t, 1700, 3400) / 10) * 10;
}

/** Launch window: the target ± launchHalf. `shift` is the learned launch
 *  offset × confidence for the speed band (0 with no data). */
export function getLaunchTargets(clubMph: number, aoaDeg: number, shift = 0, ballMph?: number): { lo: number; hi: number; target: number } {
  const t = launchTarget(clubMph, aoaDeg, ballMph) + shift;
  return { lo: +(t - WINDOW.launchHalf).toFixed(1), hi: +(t + WINDOW.launchHalf).toFixed(1), target: +t.toFixed(1) };
}

/** Spin window: the target ± spinHalf. `shift` is the learned spin offset ×
 *  confidence for the speed band (0 with no data). */
export function getSpinTargets(aoaDeg: number, shift = 0): { lo: number; hi: number; target: number } {
  const t = spinTarget(aoaDeg) + shift;
  return { lo: Math.round(t - WINDOW.spinHalf), hi: Math.round(t + WINDOW.spinHalf), target: Math.round(t) };
}

// ─── Spin classification ────────────────────────────────────────────────────────
/** Spin against its window. Without a measured or described attack angle the
 *  population prior for the speed stands in (assumedAttackAngle). */
export function classifySpin(rpm: number, speed: number, aoaDeg?: number): 'low' | 'ok' | 'high' {
  if (!rpm) return 'ok';
  const w = getSpinTargets(aoaDeg ?? assumedAttackAngle(speed));
  if (rpm < w.lo) return 'low';
  if (rpm > w.hi) return 'high';
  return 'ok';
}

// ─── Descent window + apex check (carry vs roll) ─────────────────────────────
/** fit.golf's own rule: firm ground moves the descent window 1° shallower
 *  (roll pays), soft ground 1° steeper (carry pays). The direction is well
 *  established; no source we found gives a size. */
export const GROUND_DESCENT_SHIFT = 1;

/** The descent window for a club speed. `ground` firm/soft shifts it;
 *  `shift` is the learned offset × confidence from the observation log. */
export function getDescentTargets(speedMph: number, ground?: string, shift = 0): { lo: number; hi: number } {
  const centre = WINDOW.descentAt95 + WINDOW.descentPerMph * (clampTo(speedMph, 55, 130) - 95);
  const g = ground === 'firm' ? -GROUND_DESCENT_SHIFT : ground === 'soft' ? GROUND_DESCENT_SHIFT : 0;
  return {
    lo: +(centre - WINDOW.descentHalf + g + shift).toFixed(1),
    hi: +(centre + WINDOW.descentHalf + g + shift).toFixed(1),
  };
}

/** How far past the apex range counts as clearly high or low. */
export const APEX_MARGIN = 0.1;

/**
 * Apex cross-check against the range for the club speed. Only an apex more
 * than 10% outside the range is flagged. Shown, never scored.
 */
export function apexCheck(apexFt: number, speedMph: number): { lo: number; hi: number; status: 'high' | 'low' | 'ok' } {
  const centre = WINDOW.apexAt115 * Math.pow(clampTo(speedMph, 55, 130) / 115, WINDOW.apexExponent);
  const lo = Math.round(centre * (1 - WINDOW.apexHalf));
  const hi = Math.round(centre * (1 + WINDOW.apexHalf));
  const status = apexFt > hi * (1 + APEX_MARGIN) ? 'high' : apexFt < lo * (1 - APEX_MARGIN) ? 'low' : 'ok';
  return { lo, hi, status };
}

// ─── Attack angle parsing ──────────────────────────────────────────────────────
export function parseAttackAngle(desc: string): number {
  if (!desc || desc.includes('Not sure')) return 0;
  if (desc.includes('steeply')) return -5;
  if (desc.includes('Slightly down')) return -2;
  if (desc.includes('Level')) return 0;
  if (desc.includes('Slightly up')) return 2;
  if (desc.includes('upswing')) return 5;
  return 0;
}

// ─── Attack-angle resolution (measured / described / assumed) ─────────────────

export type AoASource = 'measured' | 'described' | 'assumed';

export interface ResolvedAoA {
  deg: number;
  source: AoASource;
}

/**
 * Population prior for attack angle when the player gave us nothing —
 * amateurs typically hit slightly down with the driver (around −1.5°),
 * trending less negative as speed rises. This replaces the old silent
 * `?? 0` default: assuming dead-neutral systematically under-lofted the
 * average player. The source tag lets the UI say the assumption out loud
 * and ask for the data that would replace it.
 */
export function assumedAttackAngle(speedMph: number, handicap?: string): number {
  const band = getSpeedBand(speedMph);
  let base = -1.8; // under84
  if (band === '105plus') base = -0.9;
  else if (band === '97to104') base = -1.2;
  else if (band === '84to96') base = -1.6;

  // Handicap conditioning: better players deliver shallower on average,
  // higher handicaps steeper. Matters most for Grint-connected users whose
  // handicap is VERIFIED while their delivery is unmeasured. Clamped so the
  // prior never claims more than a plausible population value.
  const adj: Record<string, number> = {
    scratch_plus: 0.4,
    low_1to7: 0.2,
    mid_8to14: 0,
    highMid_15to20: -0.3,
    high_21plus: -0.6,
  };
  const conditioned = base + (handicap ? adj[handicap] ?? 0 : 0);
  return Math.max(-3, Math.min(0, Math.round(conditioned * 10) / 10));
}

/**
 * Resolve the attack angle the engine should fit with, in priority order:
 *   1. described — the guided flow's descriptor pills ("Slightly down…"),
 *      mapped via parseAttackAngle. "Not sure" does NOT count as described.
 *   2. measured — a numeric attackAngleDeg from a launch-monitor report.
 *      (The extractor emits null when a report omits AoA, so a present
 *      number is a real measurement; legacy sessions that stored the old
 *      0-sentinel resolve as measured-neutral, which matches old behavior.)
 *   3. assumed — the population prior above.
 */
export function resolveAttackAngle(profile: SwingProfile): ResolvedAoA {
  const desc = profile.attackAngleDesc ?? '';
  if (desc && !desc.includes('Not sure')) {
    return { deg: parseAttackAngle(desc), source: 'described' };
  }
  if (profile.attackAngleDeg !== undefined && profile.attackAngleDeg !== null) {
    return { deg: profile.attackAngleDeg, source: 'measured' };
  }
  return { deg: assumedAttackAngle(profile.clubSpeedMph, profile.handicap), source: 'assumed' };
}

/**
 * Data the engine would sharpen its recommendation with, given what this
 * profile is missing. Drives the results page's "tighten this fit" asks.
 */
export function missingDataAsks(profile: SwingProfile, aoa: ResolvedAoA): string[] {
  const asks: string[] = [];
  if (aoa.source === 'assumed') asks.push('attack-angle');
  if (aoa.source === 'described') asks.push('attack-angle-measured');
  if (!profile.backspinRpm) asks.push('spin-rate');
  if (!profile.launchAngleDeg) asks.push('launch-angle');
  return asks;
}

export function parseSpinChar(desc: string): 'low' | 'ok' | 'high' {
  if (!desc || desc.includes('Not sure') || desc.includes('About right')) return 'ok';
  if (desc.includes('High spin')) return 'high';
  if (desc.includes('Low spin')) return 'low';
  return 'ok';
}

// ─── Loft calculation ──────────────────────────────────────────────────────────

/**
 * Starting loft over (club speed, attack angle): bilinear interpolation
 * between control points, so a −1.2° and a −3.8° delivery get different
 * lofts and nothing jumps at a bucket edge. Our own table: slower speeds and
 * steeper attack angles get more loft, faster and upward less. Rows are club
 * speeds, columns attack angles; outside the table it holds the edge value.
 */
const LOFT_AOA_POINTS = [-5, -2.5, 0, 2.5, 5];
const LOFT_SPEED_POINTS = [65, 78, 90, 100, 112];
const LOFT_SURFACE: number[][] = [
  // AoA:    -5     -2.5    0      +2.5   +5
  /* 65  */ [14.0, 13.5, 13.0, 12.5, 12.0],
  /* 78  */ [13.0, 12.5, 12.0, 11.0, 10.5],
  /* 90  */ [12.5, 12.0, 11.0, 10.25, 9.75],
  /* 100 */ [12.0, 11.0, 10.25, 9.5, 8.75],
  /* 112 */ [10.5, 10.0, 9.25, 8.75, 8.0],
];

function interp1(xs: number[], x: number): { i: number; t: number } {
  if (x <= xs[0]) return { i: 0, t: 0 };
  if (x >= xs[xs.length - 1]) return { i: xs.length - 2, t: 1 };
  for (let i = 0; i < xs.length - 1; i++) {
    if (x <= xs[i + 1]) return { i, t: (x - xs[i]) / (xs[i + 1] - xs[i]) };
  }
  return { i: xs.length - 2, t: 1 };
}

/** Base loft for a (speed, AoA) pair — clamped to the surface's edges. */
export function loftSurface(speedMph: number, aoaDeg: number): number {
  const s = interp1(LOFT_SPEED_POINTS, speedMph);
  const a = interp1(LOFT_AOA_POINTS, aoaDeg);
  const r0 = LOFT_SURFACE[s.i][a.i] * (1 - a.t) + LOFT_SURFACE[s.i][a.i + 1] * a.t;
  const r1 = LOFT_SURFACE[s.i + 1][a.i] * (1 - a.t) + LOFT_SURFACE[s.i + 1][a.i + 1] * a.t;
  const loft = r0 * (1 - s.t) + r1 * s.t;
  // Quarter-degree internal resolution; catalog snapping happens later.
  return Math.round(loft * 4) / 4;
}

/** What the loft step reads. Speed and attack angle are required; the rest
 *  refine the starting loft when a golfer has them. */
export interface LoftInputs {
  /** Club speed, mph. */
  speedMph: number;
  /** Attack angle in degrees: measured, described or assumed. */
  aoaDeg: number;
  spinRpm?: number;
  launchDeg?: number;
  /** Ball speed, mph, when a report has it (else estimated from club speed). */
  ballSpeedMph?: number;
  /** The golfer's own word on their flight ("Too high", "Too low"). Used only
   *  when launch isn't measured. */
  launchChar?: string;
  landingAngleDeg?: number;
  conditions?: 'firm' | 'average' | 'soft';
  /** Learned window shifts (offset × confidence) from the observation log;
   *  zero or absent when there is no data. */
  learned?: { spinShift?: number; launchShift?: number; descentShift?: number };
}

/** The loft range a recommendation stays inside. */
export const LOFT_MIN = 8;
export const LOFT_MAX = 14;

export function calculateOptimalLoft(x: LoftInputs): number {
  const { speedMph, aoaDeg } = x;
  const surfaceLoft = loftSurface(speedMph, aoaDeg);
  let loft = surfaceLoft;

  // 1. Spin. More than 300 rpm outside its window moves loft 0.5°, plus
  //    0.25° for every further 350 rpm, up to 1.5°. Too much spin → less loft.
  const spin = x.spinRpm ?? 0;
  if (spin > 0) {
    const w = getSpinTargets(aoaDeg, x.learned?.spinShift ?? 0);
    const step = (rpm: number) => Math.min(1.5, Math.round((rpm / 700) * 2) / 4 + 0.5);
    if (spin > w.hi + 300) loft -= step(spin - w.hi - 300);
    else if (spin < w.lo - 300) loft += step(w.lo - 300 - spin);
  }

  // 2. Launch. Measured launch more than 1.5° outside its window moves loft
  //    1°, more than 3° outside 1.5°. Without a measurement, the golfer's own
  //    "too high" / "too low" moves it 1°. Too high → less loft.
  const launch = x.launchDeg ?? 0;
  if (launch > 0) {
    const w = getLaunchTargets(speedMph, aoaDeg, x.learned?.launchShift ?? 0, x.ballSpeedMph);
    if (launch > w.hi + 3) loft -= 1.5;
    else if (launch > w.hi + 1.5) loft -= 1;
    else if (launch < w.lo - 3) loft += 1.5;
    else if (launch < w.lo - 1.5) loft += 1;
  } else {
    const lc = (x.launchChar ?? '').toLowerCase();
    if (lc.includes('too high') || lc.includes('balloon')) loft -= 1;
    else if (lc.includes('too low')) loft += 1;
  }

  // 3. Descent, a cross-check. Only when spin and launch moved loft less than
  //    0.5° does a measured descent outside its window move it 0.5°: too
  //    steep → less loft. Ground firmness is already in the descent window,
  //    so step 4 is skipped and firmness never counts twice.
  const landing = x.landingAngleDeg ?? 0;
  if (landing > 0 && Math.abs(loft - surfaceLoft) < 0.5) {
    const d = getDescentTargets(speedMph, x.conditions, x.learned?.descentShift ?? 0);
    if (landing > d.hi) loft -= 0.5;
    else if (landing < d.lo) loft += 0.5;
  }

  // 4. Conditions, last and smallest. With no measured descent, firm ground
  //    takes up to 0.4° off (roll pays) and soft ground adds up to 0.4°
  //    (carry pays). Zero below 90 mph, full at 110 mph and up, and skipped
  //    when the steps above moved loft 1° or more.
  if (!(landing > 0) && (x.conditions === 'firm' || x.conditions === 'soft') && Math.abs(loft - surfaceLoft) < 1) {
    const nudge = 0.4 * clampTo((speedMph - 90) / 20, 0, 1);
    loft += x.conditions === 'firm' ? -nudge : nudge;
  }

  return +clampTo(loft, LOFT_MIN, LOFT_MAX).toFixed(2);
}

export function nearestLoft(lofts: number[], target: number): number {
  return lofts.reduce((best, l) =>
    Math.abs(l - target) < Math.abs(best - target) ? l : best
  );
}

// ─── Tempo derivation ──────────────────────────────────────────────────────────
export function deriveTempo(profile: SwingProfile): 'smooth' | 'moderate' | 'aggressive' {
  const str = (profile.tempo ?? '').toLowerCase();
  if (str.includes('smooth') || str.includes('fluid')) return 'smooth';
  if (str.includes('aggressive') || str.includes('hard')) return 'aggressive';
  return 'moderate';
}

// ─── Head scoring ──────────────────────────────────────────────────────────────
/** True unless the head is flagged unavailable in the player's hand. Absent
 *  flags = available in both hands (the default for ~every modern driver), so
 *  this is a no-op until a head is explicitly flagged one-hand-only. */
export function headAvailableForHand(h: HeadEntry, dexterity?: string): boolean {
  const lh = dexterity === 'Left Handed';
  if (lh && h.hasLH === false) return false;
  if (!lh && h.hasRH === false) return false;
  return true;
}

/** The stamped lofts offered in the player's hand — drops the opposite hand's
 *  one-hand-only lofts (e.g. a RH-only 8° never reaches a left-handed golfer). */
export function availableLoftsForHand(h: HeadEntry, dexterity?: string): number[] {
  const lh = dexterity === 'Left Handed';
  const banned = new Set(lh ? h.loftsRhOnly ?? [] : h.loftsLhOnly ?? []);
  return h.loftOptions.filter((l) => !banned.has(l));
}

/** The most The Grint's signals can add to or take from a head's score. */
export const GRINT_CAP = 15;

export function scoreHeads(
  heads: HeadEntry[],
  profile: SwingProfile,
  allFamilies: string[],
  grintSignals?: GrintSignals,
  /** Crowd prior: headId → bounded point nudge (from computeCrowdPrior).
   *  Already gated + clamped by the caller; here we just add it. */
  crowdPrior?: Record<string, number>
): { head: HeadEntry; score: number }[] {
  // Hand filter — never recommend a head that doesn't exist in the player's
  // dexterity. Default data has no flags, so this changes nothing until a
  // one-hand-only model is recorded.
  heads = heads.filter((h) => headAvailableForHand(h, profile.dexterity));
  const speed = profile.clubSpeedMph;
  const spinCat = profile.spinCategory;
  const needsDraw = profile.needsDrawBias;
  const needsFade = profile.needsFadeBias ?? false;
  const hcp = profile.handicap ?? 'mid_8to14';

  return heads.map((h) => {
    let score = 0;
    // A head may span multiple families; credit its BEST family rank.
    const fams = headFamilies(h);
    const hasFam = (f: string) => fams.includes(f);
    const ranks = fams.map((f) => allFamilies.indexOf(f)).filter((r) => r >= 0);
    if (ranks.length) score += Math.max(0, 6 - Math.min(...ranks)) * 10;

    // ─── Draw bias scoring (heavily weighted for slicers) ──────────
    if (needsDraw && h.drawBiasBuiltIn) {
      score += 30;
      // Additional boost: draw-bias family should lead for slicers even
      // if the family matrix ranks it lower
      if (hasFam('draw-bias')) score += 15;
    }
    // "Draw available" via adjustable weights is NOT the same as a
    // true draw-bias head — minimal bonus (was +8, now +3)
    if (needsDraw && h.drawBiasAvailable && !h.drawBiasBuiltIn) score += 3;
    if (!needsDraw && h.drawBiasBuiltIn) score -= 20;

    // ─── Fade bias scoring (for hookers — opposite of slicers) ────
    // Players with strong hook miss need heads that:
    //   1. Don't have built-in draw (would amplify the hook)
    //   2. Allow fade adjustment via movable weights
    if (needsFade && h.drawBiasBuiltIn) score -= 30;
    if (needsFade && h.drawBiasAvailable && !h.drawBiasBuiltIn) score += 5;
    // Hook players often handle low-spin-control well since they tend
    // to be aggressive transition players already
    if (needsFade && hasFam('low-spin-control')) score += 6;

    // ─── Desired-shape intent ─────────────────────────────────────
    // A golfer who shapes the ball on purpose doesn't want their shape
    // corrected — they want forgiveness ('keep') or workability ('workable').
    // Bias derivation already suppressed draw/fade for these, and the
    // !needsDraw draw-bias penalty above keeps fixed-draw heads away. Here we
    // steer them toward the right head character.
    if (profile.desiredShape === 'keep') {
      if (h.forgivenessTier >= 4) score += 6; // high MOI
      if (h.drawBiasAvailable && !h.drawBiasBuiltIn) score += 4; // adjustable to fine-tune
      if (hasFam('max-forgiveness')) score += 4;
      if (hasFam('low-spin-control') || hasFam('tour-workable')) score -= 4;
    } else if (profile.desiredShape === 'workable') {
      if (h.drawBiasAvailable && !h.drawBiasBuiltIn) score += 5; // movable weights to shape both ways
      if (hasFam('tour-workable') || hasFam('low-spin-control')) score += 5;
      if (h.drawBiasBuiltIn) score -= 8; // a fixed draw bias kills two-way workability
    }

    // ─── Tour-head accessibility by handicap ──────────────────────
    // Low-spin-control heads are advanced players' heads (low MOI, tight
    // margins, demand center contact). The low-handicap BENEFIT always
    // applies; the mid/high-handicap PENALTY applies only to a PURE low-spin
    // head — a head that ALSO spans versatile/max-forgiveness is forgiving
    // enough that the penalty is waived.
    if (hasFam('low-spin-control')) {
      if (hcp === 'low_1to7') score += 4;
      if (hcp === 'scratch_plus') score += 8;
      if (!hasFam('versatile-distance') && !hasFam('max-forgiveness')) {
        if (hcp === 'mid_8to14') score -= 10;
        if (hcp === 'highMid_15to20') score -= 22;
        if (hcp === 'high_21plus') score -= 32;
      }
    }

    // ─── Max-forgiveness accessibility by handicap ────────────────
    // High-handicap BENEFIT always applies (the head IS forgiving). The
    // scratch/low-handicap PENALTY applies only to a PURE max-forgiveness
    // head — one that ALSO spans versatile/low-spin is versatile enough for
    // better players, so the penalty is waived (e.g. a forgiving-yet-versatile
    // standard driver suits a low handicap fine).
    if (hasFam('max-forgiveness')) {
      if (hcp === 'highMid_15to20') score += 4;
      if (hcp === 'high_21plus') score += 6;
      if (!hasFam('versatile-distance') && !hasFam('low-spin-control')) {
        if (hcp === 'scratch_plus') score -= 25;
        if (hcp === 'low_1to7') score -= 10;
      }
    }

    // ─── Speed range fit (with sweet-spot precision) ─────────
    // Heads list a min/max speed range, but the head is most appropriate
    // at the MIDDLE of that range. A 65 mph player using a head rated
    // 65-110 is at the very edge — they'd be better served by a head
    // built around their speed (e.g., 60-95 range with 75 mph midpoint).
    // This differentiates which head wins for slow vs fast slicers
    // when multiple heads in the same family all "fit" the broad range.
    if (speed >= h.speedMinMph && speed <= h.speedMaxMph) {
      score += 12;
      const midpoint = (h.speedMinMph + h.speedMaxMph) / 2;
      const halfRange = (h.speedMaxMph - h.speedMinMph) / 2;
      // 0 = right at the midpoint, 1 = at the edge of the range
      const offsetFromCenter = halfRange > 0 ? Math.abs(speed - midpoint) / halfRange : 0;
      // Sweet spot bonus: up to +8 for being at the heart of the range,
      // tapering to 0 at the edges.
      const sweetSpotBonus = Math.round(8 * Math.max(0, 1 - offsetFromCenter));
      score += sweetSpotBonus;
    } else if (speed < h.speedMinMph) {
      score -= 15;
    } else {
      score -= 10;
    }

    // High-spin players benefit from higher-forgiveness, higher-MOI heads
    // that help stabilise the face and reduce gear effect spin.
    // Low-spin players can handle lower-forgiveness, workable heads.
    if (spinCat === 'high' && h.forgivenessTier >= 4) score += 10;
    if (spinCat === 'low' && h.forgivenessTier <= 2) score += 8;
    if (spinCat === 'ok' && h.forgivenessTier >= 3) score += 5;

    // Tour-workable is the most niche category — penalise so it only
    // surfaces for scratch+ players when nothing else fits.
    if (hasFam('tour-workable')) score -= 15;

    // ─── Grint signal nudges (verified third-party context) ───────
    // Small adjustments: launch-monitor data and handicap stay primary.
    // The Grint's total is capped at ±GRINT_CAP points.
    if (grintSignals) {
      let grint = 0;
      if (grintSignals.forgivenessHint === 'high') {
        // Strong fairway-miss / OB pattern → bias to forgiving families
        if (h.forgivenessTier >= 4) grint += 6;
        if (hasFam('max-forgiveness')) grint += 4;
        if (hasFam('draw-bias')) grint += 4;
        if (hasFam('low-spin-control') && !hasFam('versatile-distance') && !hasFam('max-forgiveness')) grint -= 6;
        if (hasFam('tour-workable')) grint -= 8;
      } else if (grintSignals.forgivenessHint === 'medium') {
        if (h.forgivenessTier >= 4) grint += 3;
        if (hasFam('tour-workable')) grint -= 3;
      }

      // Erratic round-to-round variance reinforces the forgiveness bias —
      // even when the player's fairway% looks acceptable, high-variance
      // play means a workable head will punish them on bad-contact rounds.
      if (grintSignals.consistency === 'erratic' && h.forgivenessTier <= 2) {
        grint -= 4;
      }

      // Driving-difficulty: when the tee game is the relative weak link
      // (par 4/5 scoring meaningfully worse than par 3, or the user
      // self-reports big numbers starting off the tee), bias toward
      // forgiveness. Lighter than forgivenessHint since it's a softer,
      // more inferential signal.
      if (grintSignals.drivingDifficulty === 'tee-game-weakness') {
        if (h.forgivenessTier >= 4) grint += 5;
        if (hasFam('max-forgiveness')) grint += 3;
        if (hasFam('tour-workable')) grint -= 5;
        if (hasFam('low-spin-control') && !hasFam('versatile-distance') && !hasFam('max-forgiveness')) grint -= 4;
      }
      score += clampTo(grint, -GRINT_CAP, GRINT_CAP);
    }

    // ─── Crowd prior (bounded, gated upstream) ────────────────────
    // What golfers in this cohort rated helpful, as a whole-number nudge of
    // at most ±CROWD_PRIOR_BOUND (purchases are never an input).
    if (crowdPrior) score += crowdPrior[h.id] ?? 0;

    return { head: h, score };
  });
}

// ─── Golf ball scoring ────────────────────────────────────────────────────────
export function scoreBalls(
  balls: GolfBallEntry[],
  profile: SwingProfile
): { ball: GolfBallEntry; score: number }[] {
  const speed = profile.clubSpeedMph;
  const spinCat = profile.spinCategory;
  const hcp = profile.handicap ?? 'mid_8to14';

  return balls.map((b) => {
    let score = 0;

    // Speed range fit (compression matching)
    if (speed >= b.speedMinMph && speed <= b.speedMaxMph) score += 20;
    else if (speed < b.speedMinMph) score -= 15; // too fast for this ball
    else if (speed > b.speedMaxMph) score -= 10; // too slow to compress

    // Compression band matching to speed: fast swings (105+) suit high
    // compression, moderate (84-104) mid, slow (<84) low. Bands, not numbers:
    // most makers don't publish compression (see GolfBallEntry).
    if (speed >= 105 && b.compressionBand === 'high') score += 10;
    else if (speed >= 84 && speed < 105 && b.compressionBand === 'mid') score += 10;
    else if (speed < 84 && b.compressionBand === 'low') score += 10;

    // Spin management — high-spin driver players benefit from low-spin balls
    if (spinCat === 'high' && (b.spinCharDriver === 'low' || b.spinCharDriver === 'low-mid')) score += 15;
    if (spinCat === 'high' && b.spinCharDriver === 'mid-high') score -= 5;
    if (spinCat === 'low' && (b.spinCharDriver === 'mid' || b.spinCharDriver === 'mid-high')) score += 10;
    if (spinCat === 'ok') score += 5; // neutral — all balls work reasonably

    // Handicap alignment
    const isLowHcp = hcp === 'scratch_plus' || hcp === 'low_1to7';
    const isHighHcp = hcp === 'highMid_15to20' || hcp === 'high_21plus';

    if (b.tier === 'tour' && isLowHcp) score += 8;
    if (b.tier === 'premium' && isHighHcp) score += 8;
    // Mid handicaps get slight bonus for both tiers
    if (hcp === 'mid_8to14') score += 4;

    return { ball: b, score };
  });
}

// ─── Family consistency ───────────────────────────────────────────────────────
// Adjacent families that make sense in the same recommendation.
// Prevents e.g. a tour-workable head appearing alongside a max-forgiveness head.
const FAMILY_ADJACENCY: Record<string, string[]> = {
  'tour-workable':      ['tour-workable', 'low-spin-control'],
  'low-spin-control':   ['low-spin-control', 'tour-workable', 'versatile-distance'],
  'versatile-distance': ['versatile-distance', 'low-spin-control', 'max-forgiveness'],
  'max-forgiveness':    ['max-forgiveness', 'versatile-distance', 'draw-bias', 'lightweight-speed'],
  'draw-bias':          ['draw-bias', 'max-forgiveness', 'versatile-distance', 'lightweight-speed'],
  'lightweight-speed':  ['lightweight-speed', 'max-forgiveness', 'draw-bias'],
};

function getCompatibleFamilies(anchorFamily: string): string[] {
  return FAMILY_ADJACENCY[anchorFamily] ?? [anchorFamily];
}

/**
 * A head's families. Most heads belong to one family (`family`), but some
 * genuinely span two (e.g. a forgiving-yet-versatile standard driver). When
 * `families` is set it is authoritative; otherwise we fall back to `[family]`.
 */
export function headFamilies(h: { family: string; families?: string[] }): string[] {
  return h.families && h.families.length ? h.families : [h.family];
}

/**
 * Greedy brand-diverse fill. Keeps the seed picks (e.g. the #1 anchor), then
 * fills up to `limit` from `pool` (assumed score-descending), preferring
 * brands not already used so the three spots show different manufacturers for
 * the user to consider. Only repeats a brand if there aren't enough distinct
 * ones to reach `limit` — we'd rather show three options than drop one.
 */
function pickBrandDiverse(seed: HeadEntry[], pool: HeadEntry[], limit: number): HeadEntry[] {
  const picks = [...seed];
  const usedIds = new Set(picks.map((h) => h.id));
  const usedBrands = new Set(picks.map((h) => h.brand));
  // Pass 1 — highest-scoring head from a not-yet-used brand.
  for (const h of pool) {
    if (picks.length >= limit) break;
    if (usedIds.has(h.id) || usedBrands.has(h.brand)) continue;
    picks.push(h);
    usedIds.add(h.id);
    usedBrands.add(h.brand);
  }
  // Pass 2 — only if still short, backfill with the best remaining heads
  // regardless of brand.
  for (const h of pool) {
    if (picks.length >= limit) break;
    if (usedIds.has(h.id)) continue;
    picks.push(h);
    usedIds.add(h.id);
  }
  return picks.slice(0, limit);
}

/**
 * Select top 3 heads with family consistency.
 *
 * Standard case (non-slicer):
 *   1. Pick the highest-scoring head as the anchor.
 *   2. Constrain picks 2-3 to families compatible with the anchor.
 *
 * Slicer case (needsDraw=true):
 *   1. Pick #1: best built-in draw-bias head
 *   2. Pick #2: second-best built-in draw-bias head
 *   3. Pick #3: best non-draw-bias head with adjustable draw, from a
 *      compatible family (max-forgiveness, versatile-distance, or
 *      lightweight-speed). Gives the user a "safer alternative" to
 *      draw bias rather than a third near-identical draw head.
 */
export function selectConsistentHeads(
  scored: { head: HeadEntry; score: number }[],
  needsDraw: boolean,
  /**
   * Optional brand preference (one of the brand names in heads.json,
   * e.g. "Titleist" / "TaylorMade" / etc.). When set, the highest-
   * scoring head from that brand is placed at position #1. Positions
   * #2 and #3 are selected brand-agnostically from the remaining
   * scored list using the standard family-adjacency rules. If no head
   * from the preferred brand is in the scored list (unlikely — would
   * mean engine has nothing for that brand at the user's profile),
   * the function falls back to the standard selection silently.
   *
   * Tokens "no_preference", "other", or undefined skip this branch.
   */
  brandPreference?: string
): HeadEntry[] {
  if (scored.length === 0) return [];

  // ─── Brand-preference branch ──────────────────────────────
  // When a real brand is provided, slot its top-scored head as #1 and
  // fill #2/#3 from the brand-agnostic list. Applies BEFORE the slicer
  // logic so brand preference wins (the user explicitly asked for it).
  const isRealBrandPref =
    !!brandPreference &&
    brandPreference !== 'no_preference' &&
    brandPreference !== 'other';

  if (isRealBrandPref) {
    const brandHeads = scored.filter((x) => x.head.brand === brandPreference);
    if (brandHeads.length > 0) {
      const top = brandHeads[0].head;
      // Build the rest brand-agnostic from the remaining pool (excluding
      // the preferred-brand pick we already placed)
      const rest = scored.filter((x) => x.head.id !== top.id);
      const tail = selectConsistentHeads(rest, needsDraw); // recursive: no brand pref this time
      // Keep the preferred-brand pick at #1, then prefer different brands for
      // #2/#3 so the alternatives aren't all the same manufacturer.
      return pickBrandDiverse([top], tail, 3);
    }
    // No heads from the preferred brand qualified — fall through to
    // brand-agnostic selection. The rationale prompt will surface
    // this with a "we couldn't find a great fit from your preferred
    // brand" line.
  }

  // ─── Slicer-specific selection ────────────────────────────
  if (needsDraw) {
    const drawBuiltIn = scored.filter((x) => x.head.drawBiasBuiltIn);
    const drawAdjustableNonBuiltIn = scored.filter(
      (x) =>
        !x.head.drawBiasBuiltIn &&
        x.head.drawBiasAvailable &&
        headFamilies(x.head).some((f) =>
          ['max-forgiveness', 'versatile-distance', 'lightweight-speed', 'draw-bias'].includes(f)
        )
    );

    const picks: HeadEntry[] = [];

    // #1: best built-in draw-bias head.
    if (drawBuiltIn.length > 0) picks.push(drawBuiltIn[0].head);
    // #2: next-best built-in draw, preferring a DIFFERENT brand than #1 so a
    // slicer doesn't see two near-identical same-brand draw heads.
    if (drawBuiltIn.length > 1) {
      const diffBrand = drawBuiltIn.slice(1).find((x) => x.head.brand !== picks[0]?.brand);
      picks.push((diffBrand ?? drawBuiltIn[1]).head);
    }

    // #3: highest-scoring adjustable-draw head from a slicer-compatible
    // family, again preferring a brand not already shown.
    if (drawAdjustableNonBuiltIn.length > 0) {
      const usedBrands = new Set(picks.map((h) => h.brand));
      const diffBrand = drawAdjustableNonBuiltIn.find((x) => !usedBrands.has(x.head.brand));
      picks.push((diffBrand ?? drawAdjustableNonBuiltIn[0]).head);
    } else if (drawBuiltIn.length > 2) {
      // Fallback: only if we have nothing else, fall back to a 3rd built-in draw
      picks.push(drawBuiltIn[2].head);
    }

    if (picks.length === 3) return picks;
    // If we couldn't find 3 picks above, fall through to the standard logic
  }

  // ─── Standard selection (non-slicer or fallback) ──────────
  // #1 is the best-fitting head. Brand balance is achieved structurally (via
  // consistent family/forgiveness classification across brands), NOT by
  // rotating the anchor — rotation was found to inflate the most-ubiquitous
  // brand, since it sits in nearly every near-tie tier.
  const anchor = scored[0].head;
  // Union the compatible families across all of the anchor's families.
  const compatible = [...new Set(headFamilies(anchor).flatMap(getCompatibleFamilies))];

  const remaining = scored.slice(1).filter((x) => {
    const xf = headFamilies(x.head);
    // Allow if ANY of the head's families is compatible with the anchor
    if (xf.some((f) => compatible.includes(f))) return true;
    // Special case: if player needs draw bias, allow draw-bias heads
    if (needsDraw && xf.includes('draw-bias')) return true;
    return false;
  });

  // Keep the top-scoring anchor, then prefer different brands for #2/#3 so
  // the user sees variety rather than two near-identical same-brand heads.
  return pickBrandDiverse([anchor], remaining.map((x) => x.head), 3);
}
