/**
 * Top-of-bag carry & gapping model (the foundation of the bag fitter).
 *
 * The bag-builder fitter is gapping-driven: given a player's driver speed we
 * estimate the CARRY of each club slot at a given loft, then recommend the
 * loft that fills the next ~gap below the club above it — from the
 * mini-driver / strong-3-wood, through fairway woods and hybrids, down to the
 * 4-iron-spot decision.
 *
 * This module is pure + dependency-free so it's easy to test and tune. Every
 * golf assumption below is an explicit, named constant — these are sane
 * fitter-grade estimates, NOT promises, and are expected to be tuned against
 * real launch-monitor gapping data. We deliberately model carry as a function
 * of LOFT (not fixed per club name) so we can recommend a loft to consider.
 *
 * Model (per player driver speed):
 *   driverCarry      ≈ speed × DRIVER_CARRY_PER_MPH        (clamped)
 *   clubCarry(loft)  ≈ driverCarry − drop·(loft − driverLoft) − typeOffset
 * where `drop` (yards lost per degree of loft above the driver) and
 * `typeOffset` (length/CG efficiency penalty) vary by club family. Woods
 * carry farthest at a given loft, then hybrids, then long/utility irons —
 * which is why the 4-iron spot is a launch/forgiveness decision, not just
 * distance.
 */

export type ClubFamily = 'wood' | 'hybrid' | 'iron';

// ─── Tunable golf assumptions ───────────────────────────────────────────────
/** Driver carry yards per mph of clubhead speed (typical amateur; tour is a
 *  touch higher ~2.45 due to better smash + launch). */
export const DRIVER_CARRY_PER_MPH = 2.3;
/** Reference driver loft the loft-drop is measured from. */
export const REF_DRIVER_LOFT = 10.5;
/** Yards of carry lost per degree of loft above the driver, by family. */
export const WOOD_LOFT_DROP = 4.0;
export const HYBRID_LOFT_DROP = 4.3;
export const IRON_LOFT_DROP = 5.0;
/** Fixed carry penalty vs a wood at the same loft (shorter shaft / higher CG
 *  / less ball speed). Woods are the baseline (0). */
export const HYBRID_CARRY_OFFSET = 5;
export const IRON_CARRY_OFFSET = 8;
/** Target carry gap (yards) between adjacent top-of-bag clubs. */
export const IDEAL_GAP_YDS = 13;
/** Carry clamps so wild speed inputs don't produce nonsense. */
const MIN_CARRY = 90;
const MAX_CARRY = 330;

function familyParams(family: ClubFamily): { drop: number; offset: number } {
  if (family === 'wood') return { drop: WOOD_LOFT_DROP, offset: 0 };
  if (family === 'hybrid') return { drop: HYBRID_LOFT_DROP, offset: HYBRID_CARRY_OFFSET };
  return { drop: IRON_LOFT_DROP, offset: IRON_CARRY_OFFSET };
}

// ─── Known carries — player-reported anchors for the model ─────────────────

/**
 * Optional player-reported carry distances. Every field is optional — the
 * model estimates anything not provided. These anchor the gap math to
 * reality instead of pure speed extrapolation:
 *
 *   driverCarryYds       → replaces the speed×2.3 top anchor (and recalibrates
 *                          every downstream estimate via effectiveGapSpeed)
 *   topSlotCarryYds      → the player's CURRENT club below the driver. With
 *                          that club's loft (or type) it is converted to the
 *                          recommended club's loft and anchors the top of the
 *                          filler span, and it calibrates the distance scale;
 *                          without one it is shown, not used
 *   midCarryYds          → the player's current mid wood/hybrid; shown as a
 *                          reported marker on the gapping ladder
 *   longestIron          → which iron actually starts their set ("4-iron")
 *   longestIronCarryYds  → its real carry; anchors the bottom of the span and
 *                          calibrates the distance scale (calibratedGapSpeed)
 */
export interface KnownCarries {
  driverCarryYds?: number;
  topSlotCarryYds?: number;
  midCarryYds?: number;
  longestIron?: '3-iron' | '4-iron' | '5-iron' | '6-iron' | '7-iron';
  longestIronCarryYds?: number;
}

/** Plausibility window for player-reported carries — outside it we fall
 *  back to the model rather than anchoring on a typo. */
export const KNOWN_CARRY_MIN = 80;
export const KNOWN_CARRY_MAX = 360;

/** True when a reported carry is inside the plausibility window. */
export function isPlausibleCarry(yds: number | undefined): yds is number {
  return typeof yds === 'number' && yds >= KNOWN_CARRY_MIN && yds <= KNOWN_CARRY_MAX;
}

/**
 * The speed to drive the GAP MATH with. When the player reports a real
 * driver carry we invert it through the carry model so every downstream
 * loft↔carry estimate scales to their actual distance, not the speed×2.3
 * stereotype. Launch-physics gates (mini-driver minimum speed, 3-wood
 * deck thresholds) must keep using the real swing speed — this is only
 * for distance math.
 */
export function effectiveGapSpeed(speedMph: number, known?: KnownCarries): number {
  if (known && isPlausibleCarry(known.driverCarryYds)) {
    return known.driverCarryYds / DRIVER_CARRY_PER_MPH;
  }
  return speedMph;
}

/** A club the player carries now, with its reported carry and loft: a point
 *  the carry model can be made to pass through. */
export interface CarryAnchor {
  carry: number;
  loftDeg: number;
  family: ClubFamily;
}

/** The driver speed at which the carry model passes through an anchor. */
export function speedForAnchor(a: CarryAnchor): number {
  const { drop, offset } = familyParams(a.family);
  const driverCarry = a.carry + drop * Math.max(0, a.loftDeg - REF_DRIVER_LOFT) + offset;
  return driverCarry / DRIVER_CARRY_PER_MPH;
}

/**
 * The speed to run the gap math at, from the best distance data the player
 * gave: a reported driver carry first; otherwise the average of the speeds
 * implied by the clubs they reported with a known loft (their own distances
 * beat the speed×2.3 stereotype); otherwise their swing speed.
 */
export function calibratedGapSpeed(speedMph: number, known?: KnownCarries, anchors: CarryAnchor[] = []): number {
  if (known && isPlausibleCarry(known.driverCarryYds)) return effectiveGapSpeed(speedMph, known);
  const usable = anchors.filter((a) => isPlausibleCarry(a.carry));
  if (usable.length === 0) return speedMph;
  return usable.reduce((sum, a) => sum + speedForAnchor(a), 0) / usable.length;
}

/** Estimated driver carry (yards) from clubhead speed. */
export function estimateDriverCarry(driverSpeedMph: number): number {
  const c = driverSpeedMph * DRIVER_CARRY_PER_MPH;
  return Math.round(Math.max(MIN_CARRY, Math.min(MAX_CARRY, c)));
}

/** Estimated carry (yards) for a club of `family` at `loftDeg`, for a player
 *  of the given driver speed. Monotonically decreasing in loft. */
export function estimateClubCarry(
  driverSpeedMph: number,
  loftDeg: number,
  family: ClubFamily
): number {
  const driverCarry = estimateDriverCarry(driverSpeedMph);
  const { drop, offset } = familyParams(family);
  const loftAboveDriver = Math.max(0, loftDeg - REF_DRIVER_LOFT);
  const carry = driverCarry - drop * loftAboveDriver - offset;
  return Math.round(Math.max(MIN_CARRY, Math.min(MAX_CARRY, carry)));
}

/** Inverse of estimateClubCarry: the loft (°, nearest 0.5) of `family` that
 *  carries ~`targetCarry` for this player. */
export function loftForTargetCarry(
  driverSpeedMph: number,
  targetCarry: number,
  family: ClubFamily
): number {
  const driverCarry = estimateDriverCarry(driverSpeedMph);
  const { drop, offset } = familyParams(family);
  const loft = REF_DRIVER_LOFT + (driverCarry - offset - targetCarry) / drop;
  return Math.round(loft * 2) / 2;
}

/** Recommend the loft of `family` that sits ~`gap` yards below `aboveCarry`. */
export function recommendNextLoft(
  driverSpeedMph: number,
  aboveCarry: number,
  family: ClubFamily,
  gap: number = IDEAL_GAP_YDS
): { loftDeg: number; carry: number } {
  const loftDeg = loftForTargetCarry(driverSpeedMph, aboveCarry - gap, family);
  return { loftDeg, carry: estimateClubCarry(driverSpeedMph, loftDeg, family) };
}

// ─── Gap tolerance — position-aware bands ──────────────────────────────────

/**
 * Where in the bag a gap sits. Tolerances differ by position — fitter
 * convention is that the driver-to-top-slot gap runs wide naturally (you
 * hit the driver a LOT farther than anything else), while the gaps feeding
 * into the irons are where approach-shot precision lives and should be
 * tightest.
 */
export type GapPosition = 'driver-to-top' | 'mid-bag' | 'into-irons';

/**
 * Verdict on a single gap.
 *   overlap — two clubs doing the same job; a slot is being wasted
 *   tight   — closer than ideal but not redundant
 *   good    — inside the healthy band for this position
 *   warn    — wider than ideal; watch it
 *   wide    — a real hole in the bag at this position
 */
export type GapVerdict = 'overlap' | 'tight' | 'good' | 'warn' | 'wide';

/** Per-position tolerance bands (yards). A gap below `overlapBelow` is a
 *  redundant club; inside [goodMin, goodMax] is healthy; above `wideAbove`
 *  is a genuine hole. Between bands → tight/warn. The driver-to-top band
 *  starts low because a mini-driver intentionally sits only ~7 yds below
 *  the driver — that's a designed-in small gap, not redundancy. */
export const GAP_BANDS: Record<
  GapPosition,
  { overlapBelow: number; goodMin: number; goodMax: number; wideAbove: number }
> = {
  'driver-to-top': { overlapBelow: 5, goodMin: 5, goodMax: 25, wideAbove: 32 },
  'mid-bag': { overlapBelow: 6, goodMin: 10, goodMax: 17, wideAbove: 22 },
  'into-irons': { overlapBelow: 6, goodMin: 10, goodMax: 15, wideAbove: 20 },
};

/** Assess one gap against the tolerance band for its bag position. */
export function assessGap(gapYds: number, position: GapPosition): GapVerdict {
  const b = GAP_BANDS[position];
  if (gapYds < b.overlapBelow) return 'overlap';
  if (gapYds < b.goodMin) return 'tight';
  if (gapYds <= b.goodMax) return 'good';
  if (gapYds <= b.wideAbove) return 'warn';
  return 'wide';
}

/** The widest single gap a one-filler layout leaves over `spanYds` (the
 *  filler splits the span evenly, so it's span/2). Used to decide whether
 *  the two-filler trade-off is worth surfacing. */
export function maxGapWithFillers(spanYds: number, numFillers: number): number {
  return spanYds / (numFillers + 1);
}

export interface BagSlotInput {
  /** Label, e.g. "Driver", "Strong 3-wood", "5-wood", "4-iron spot". */
  slot: string;
  family: ClubFamily;
  /** Loft in degrees (ignored for the driver slot — it uses driverCarry). */
  loftDeg: number;
  isDriver?: boolean;
}
export interface BagSlotResult extends BagSlotInput {
  carry: number;
  /** Yards between this club's carry and the club above it (null for the
   *  longest club). */
  gapBelowPrev: number | null;
}

/**
 * Compute carries + gaps for an ordered (longest → shortest) set of slots.
 * Lets the UI show the bag laid out with the distance between each club.
 */
export function computeBagGaps(
  driverSpeedMph: number,
  slots: BagSlotInput[]
): BagSlotResult[] {
  let prevCarry: number | null = null;
  return slots.map((s) => {
    const carry = s.isDriver
      ? estimateDriverCarry(driverSpeedMph)
      : estimateClubCarry(driverSpeedMph, s.loftDeg, s.family);
    const gapBelowPrev = prevCarry === null ? null : prevCarry - carry;
    prevCarry = carry;
    return { ...s, carry, gapBelowPrev };
  });
}
