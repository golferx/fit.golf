/**
 * Per-club-type fitting models (measured-fitting, extends measuredFit beyond
 * drivers).
 *
 * A driver is fit for distance (low spin, high launch); a fairway wood / hybrid /
 * long iron used as a GAP or APPROACH club is fit for the opposite thing —
 * GREEN-HOLDING. The deciding metric there is descent (landing) angle, not smash
 * or minimum spin. These windows + the club-type mapper let the analyzer score
 * an approach club against the right target instead of a driver window (which is
 * meaningless for a 7-wood — woods are *supposed* to spin more than drivers).
 *
 * Windows are research-grounded approximations for a mid-speed player hitting an
 * APPROACH (holding a green), to refine as real per-club-type fittings accrue.
 * TrackMan reports the club-type dropdown per session (StrokeGroup.Club), which
 * `clubClassFromTrackman` maps to a class — so classification is automatic.
 */

export type ClubClass = 'driver' | 'fairway-wood' | 'hybrid' | 'iron' | 'wedge' | 'unknown';

/** Map TrackMan's per-session Club string ("7Wood", "3Hybrid", "4Iron", …) to a
 *  fitting class. Free-text-tolerant. */
export function clubClassFromTrackman(club?: string | null): ClubClass {
  if (!club) return 'unknown';
  const c = club.toLowerCase();
  if (c.includes('driver')) return 'driver';
  if (c.includes('wood')) return 'fairway-wood'; // 3Wood / 4Wood / 5Wood / 7Wood …
  if (c.includes('hybrid') || c.includes('rescue') || c.includes('utility')) return 'hybrid';
  if (c.includes('wedge')) return 'wedge'; // "50Wedge"/"56Wedge"/"PW"→ wedge (before iron)
  if (c.includes('iron')) return 'iron';
  return 'unknown';
}

/** Standard (stock) playing length in inches, when a report doesn't note a
 *  custom length (unless noted, assume standard). Driver has one
 *  standard; wedges are ~one length; woods/hybrids/irons are club-number
 *  dependent, so they return undefined (the specific club length is needed). */
const STANDARD_LENGTH_IN: Partial<Record<ClubClass, number>> = {
  driver: 45.5,
  wedge: 35.5,
};
export function standardLengthIn(clubClass: ClubClass): number | undefined {
  return STANDARD_LENGTH_IN[clubClass];
}

export interface ClubWindow {
  /** Descent (landing) angle window for holding a green, degrees. */
  descentDeg: [number, number];
  /** Typical good spin band for this class at approach, rpm. */
  spinRpm: [number, number];
  /** Launch window, degrees. */
  launchDeg: [number, number];
}

/**
 * Target windows by class for an APPROACH (green-holding) shot. Steeper clubs
 * hold greens; a fairway wood landing under ~38° runs out, a long iron under
 * ~45° won't stop. Driver has no approach window (it's a distance club).
 */
export const APPROACH_WINDOWS: Record<Exclude<ClubClass, 'driver' | 'unknown' | 'wedge'>, ClubWindow> = {
  'fairway-wood': { descentDeg: [38, 47], spinRpm: [3000, 4200], launchDeg: [12, 17] },
  hybrid: { descentDeg: [42, 50], spinRpm: [3500, 4800], launchDeg: [13, 19] },
  iron: { descentDeg: [45, 53], spinRpm: [4500, 7500], launchDeg: [14, 21] },
};

const inWin = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
/** Plateau score: 1.0 anywhere INSIDE the window (all in-window values are
 *  equally "good" — the tiebreaker between them is carry, a separate axis),
 *  decaying to 0 over a half-width once you leave it. */
function windowScore(v: number, [lo, hi]: [number, number]): number {
  if (v >= lo && v <= hi) return 1;
  const half = (hi - lo) / 2 || 1;
  const dist = v < lo ? lo - v : v - hi;
  return +Math.max(0, 1 - dist / half).toFixed(3);
}

export interface ApproachFit {
  clubClass: ClubClass;
  /** 0..1 green-holding fit — descent-weighted (the deciding metric), lightly
   *  blended with spin/launch. Null when the class has no approach window. */
  score: number | null;
  descentInWindow: boolean | null;
  notes: string[];
}

/**
 * Score one session's averages against its club-class approach window. Descent
 * angle carries the most weight (green-holding is the job); spin/launch refine.
 */
export function approachFit(
  clubClass: ClubClass,
  m: { landingAngleDeg?: number; spinRpm?: number; launchDeg?: number },
  /** Learned per-class spin/launch window shift (offset × confidence) from the
   *  observation log. Shifts the spin + launch windows; descent is not learned.
   *  0/undefined when the model has no data for this class. */
  shift?: { spinShift?: number; launchShift?: number }
): ApproachFit {
  const notes: string[] = [];
  if (clubClass === 'driver' || clubClass === 'unknown' || clubClass === 'wedge') {
    return { clubClass, score: null, descentInWindow: null, notes: ['No approach window for this club class yet.'] };
  }
  const base = APPROACH_WINDOWS[clubClass];
  const ss = shift?.spinShift ?? 0;
  const ls = shift?.launchShift ?? 0;
  const w: ClubWindow = {
    descentDeg: base.descentDeg,
    spinRpm: [base.spinRpm[0] + ss, base.spinRpm[1] + ss],
    launchDeg: [base.launchDeg[0] + ls, base.launchDeg[1] + ls],
  };
  const d = m.landingAngleDeg;
  if (d === undefined) {
    return { clubClass, score: null, descentInWindow: null, notes: ['No landing angle in the report — can’t score green-holding.'] };
  }
  const descentInWindow = inWin(d, w.descentDeg);
  if (d < w.descentDeg[0]) notes.push(`descent ${d}° is shallow for a ${clubClass} — it will run, not hold`);
  else if (d > w.descentDeg[1]) notes.push(`descent ${d}° is steep — may balloon / lose carry`);
  else notes.push(`descent ${d}° holds a green`);

  // Descent carries 70% of the weight (green-holding is the job); spin + launch
  // refine when present. Normalise by the weight actually used so a descent-only
  // read isn't capped below 1.
  let sum = 0.7 * windowScore(d, w.descentDeg);
  let total = 0.7;
  if (m.spinRpm !== undefined) { sum += 0.15 * windowScore(m.spinRpm, w.spinRpm); total += 0.15; }
  if (m.launchDeg !== undefined) { sum += 0.15 * windowScore(m.launchDeg, w.launchDeg); total += 0.15; }

  return { clubClass, score: +(sum / total).toFixed(3), descentInWindow, notes };
}
