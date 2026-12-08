/**
 * Top-of-bag fitter.
 *
 * the top slot (just below the driver) is an EITHER/OR: a player
 * carries the driver plus one of { mini-driver, fairway wood } there. So we
 * first DECIDE the sub-type from the player's stated use + speed
 * (decideTopSlot), recommend the better fit, and surface the other as a
 * flagged alternative. Within the chosen sub-type we score catalog clubs —
 * only those that can actually be set to the gap-filling loft (canCoverLoft,
 * adjustable or bonded).
 *
 * the SECONDARY slots between the top slot and the longest iron.
 * Gap-driven: we compute the carry distance from the top slot down to the
 * player's longest playable iron, work out how many filler clubs the player
 * needs to keep gaps near IDEAL_GAP_YDS, then per slot decide fairway-wood vs
 * hybrid and pick brand-diverse catalog options. See decideSecondarySlots /
 * fitSecondarySlots below.
 *
 * the LONG-IRON slot ("4-iron spot"): given the loft the player's
 * iron set should start at (from the handicap table), decide whether that
 * club should be a traditional long iron, a hybrid, a utility iron, or a
 * high-loft wood (9-wood / 7-wood). Picks catalog options for the three
 * catalog-backed types; for "long iron" we return a descriptive note since
 * iron sets aren't in our catalog. See decideLongIronSlot / fitLongIronSlot.
 */
import { allClubs, canCoverLoft, settingForLoft } from './clubs';
import {
  estimateDriverCarry,
  estimateClubCarry,
  loftForTargetCarry,
  calibratedGapSpeed,
  type CarryAnchor,
  isPlausibleCarry,
  maxGapWithFillers,
  GAP_BANDS,
  IDEAL_GAP_YDS,
} from './bagGapping';
import { resolveAttackAngle, type ResolvedAoA } from './fittingEngine';
import type { ClubEntry, SwingProfile } from './types';
import { sortByScoreNeutral } from './ties';

/** A mini-driver sits only ~7 yds below the driver (it's a tee alternative,
 *  not a gap-filler); a fairway wood fills the standard gap. */
export const MINI_GAP_YDS = 7;
export const FW_GAP_YDS = IDEAL_GAP_YDS;
/** Minimum driver speed to make a low-loft, deep-faced mini-driver worthwhile. */
export const MINI_MIN_SPEED = 95;

/** Canonical 3-wood loft. Real-world standard; what virtually every "3W" is. */
export const THREE_WOOD_LOFT = 15;
/** Canonical 4-wood loft. Sits in the 16-17° range and lives in catalog
 *  hosels that adjust around 16-16.5° — actually launchable off the deck. */
export const FOUR_WOOD_LOFT = 17;
/** Minimum driver speed to pair the 3-wood (15°) with the driver in a
 *  DECK-only setup. Below this the 3-wood is hard to launch off the turf;
 *  a 4-wood is the right call instead. */
export const THREE_WOOD_DECK_MIN_SPEED = 110;
/** Minimum driver speed for a 3-wood in a TEE-AND-DECK (both) setup. The
 *  tee usage makes a 3-wood viable a touch earlier — at 100 mph an average
 *  golfer can launch a 3-wood off the tee even if it's marginal off the deck. */
export const THREE_WOOD_BOTH_MIN_SPEED = 100;

export type TopSlotType = 'mini-driver' | 'fairway-wood';

export interface TopSlotDecision {
  primary: TopSlotType;
  alternative: TopSlotType;
  reason: string;
  /** Gap-filling loft target for the primary / alternative sub-types. */
  targetLoftPrimary: number;
  targetLoftAlt: number;
  gappingNote: string;
  /** Human label for the recommended fairway-wood class ("3-wood" or "4-wood")
   *  when primary is fairway-wood. Empty string when the primary is a mini. */
  fwClass: '' | '3-wood' | '4-wood';
  /** Attack angle the gates ran on and how it was obtained — same
   *  measured/described/assumed model as the driver flow. */
  aoa?: { degUsed: number; source: 'measured' | 'described' | 'assumed' };
}

/**
 * Attack angle shifts the launchability gates. A steep-down delivery
 * compresses fairway woods off the deck — a −3° player can launch a 3-wood
 * at speeds where a sweeping +3° player can't. 2.5 mph of gate per degree
 * of AoA, capped at ±7.5 mph, applied to the wood gates (driver-adjacent
 * sweeping motion). Same translation the driver loft surface got: deliver
 * data moves the recommendation continuously instead of speed alone.
 */
export function aoaGateShiftMph(aoaDeg: number): number {
  return Math.max(-7.5, Math.min(7.5, -aoaDeg * 2.5));
}

/**
 * Choose the conventional fairway-wood loft for a player.
 *
 * Real fairway woods come in discrete loft buckets: 13.5° (TD strong 3W),
 * 15° (standard 3W), 16-17° (4W), 18° (5W), 21° (7W), 24° (9W). The
 * previous gap-math approach computed arbitrary values like 14° that don't
 * map to a real club. This function instead picks the closest CONVENTIONAL
 * loft for the speed + use intent, then the catalog's adjustable hosels do
 * the fine-tuning around it.
 *
 * Rules:
 *  - ≥110 mph (any use)                → 3-wood (15°)  — highest-speed players
 *                                          can launch a 3-wood off the deck
 *  - 100-109 mph + use === 'both'      → 3-wood (15°)  — tee usage carries
 *                                          the 3-wood; deck use is marginal but OK
 *  - 100-109 mph + use === 'deck'      → 4-wood (17°)  — pure deck use at sub-110
 *                                          benefits from the extra loft
 *  - <100 mph (any use)                → 4-wood (17°)  — launch dominates
 *  - 'tee' + slow speed                → 4-wood (17°)  — higher loft for tee
 *                                          launch when the player can't get
 *                                          a 3-wood up; mini-driver branch
 *                                          handles the fast tee case earlier
 */
function chooseFairwayLoft(
  use: 'tee' | 'deck' | 'both',
  speed: number,
  aoaDeg: number
): {
  loft: number;
  fwClass: '3-wood' | '4-wood';
  /** mph between the player's speed and the gate that decided the class —
   *  small values mean "either club works"; the caller surfaces that. */
  gateMarginMph: number;
} {
  const shift = aoaGateShiftMph(aoaDeg);
  const deckGate = THREE_WOOD_DECK_MIN_SPEED - shift;
  const bothGate = THREE_WOOD_BOTH_MIN_SPEED - shift;
  if (speed >= deckGate) {
    return { loft: THREE_WOOD_LOFT, fwClass: '3-wood', gateMarginMph: speed - deckGate };
  }
  if (use === 'both' && speed >= bothGate) {
    return { loft: THREE_WOOD_LOFT, fwClass: '3-wood', gateMarginMph: speed - bothGate };
  }
  const nearestGate = use === 'both' ? bothGate : deckGate;
  return { loft: FOUR_WOOD_LOFT, fwClass: '4-wood', gateMarginMph: speed - nearestGate };
}

/**
 * Decide mini-driver vs fairway wood for the top slot. A mini-driver only
 * makes sense as a TEE club with enough speed to launch a low-loft deep head;
 * off the deck (or for slower players) a fairway wood is the right call.
 */
export function decideTopSlot(profile: SwingProfile): TopSlotDecision {
  const speed = profile.clubSpeedMph;
  const use = profile.topSlotUse ?? 'both';
  // Gap math runs on the effective speed (anchored to a reported driver
  // carry when the player gave one); launch-physics gates below keep using
  // the real swing speed.
  const gapSpeed = gapSpeedFor(profile);
  const driverCarry = driverCarryFor(profile);
  // Mini-driver loft still derives from gap math (mini sits only ~7 yds below
  // the driver; the conventional buckets don't apply since a mini is
  // intentionally close-to-driver, not a normal FW spacing).
  const miniLoft = loftForTargetCarry(gapSpeed, driverCarry - MINI_GAP_YDS, 'wood');

  // Attack angle (measured / described / assumed prior — same resolver as
  // the driver flow) shifts the launchability gates: steep-down deliveries
  // compress woods off the deck, upward sweepers need more speed. The mini
  // gate shifts the OPPOSITE way — a mini-driver is a tee club, and hitting
  // up is what makes a low-loft deep face launch off a tee.
  const aoa: ResolvedAoA = resolveAttackAngle(profile);
  const miniGate = MINI_MIN_SPEED - Math.max(-7.5, Math.min(7.5, aoa.deg * 2.5));
  const fw = chooseFairwayLoft(use, speed, aoa.deg);

  let primary: TopSlotType;
  let reason: string;
  let fwClass: '' | '3-wood' | '4-wood' = '';
  if (use === 'tee' && speed >= miniGate) {
    primary = 'mini-driver';
    reason = `You want a controllable tee club and have the speed (${speed} mph) to launch a mini-driver — it backs up the driver for accuracy without giving up much distance.`;
  } else if (use === 'tee') {
    primary = 'fairway-wood';
    fwClass = fw.fwClass;
    reason = `You want a tee club, but at ${speed} mph a ${fw.fwClass} (${fw.loft}°) launches more easily off the tee than a low-loft mini-driver — and stays usable off the deck.`;
  } else if (use === 'deck') {
    primary = 'fairway-wood';
    fwClass = fw.fwClass;
    reason =
      fw.fwClass === '3-wood'
        ? `You need a club you can hit off the deck, and at ${speed} mph you have the speed to launch a 3-wood (15°) cleanly off the turf — the longest deck-friendly wood option.`
        : `You need a club you can hit off the deck. At ${speed} mph a 4-wood (16-17°) launches noticeably easier off the turf than a 3-wood — the extra loft becomes real distance.`;
  } else {
    // use === 'both'
    primary = 'fairway-wood';
    fwClass = fw.fwClass;
    reason =
      fw.fwClass === '3-wood'
        ? `For tee + deck use, a 3-wood (15°) at ${speed} mph is the versatile call — long enough to back up the driver off the tee, launchable enough to keep working off the deck.`
        : `For tee + deck use at ${speed} mph, a 4-wood (16-17°) is the versatile call — the extra loft launches reliably off the deck, and it still gives you a tee option when you don't want the driver.`;
  }
  const alternative: TopSlotType = primary === 'mini-driver' ? 'fairway-wood' : 'mini-driver';

  // For mini-driver primary the alt is a FW — pick its conventional loft via
  // the same chooser. For FW primary the alt is a mini, use the gap-math loft.
  const targetLoftAlt = primary === 'mini-driver' ? fw.loft : miniLoft;

  // Gap note — qualitative only. Carry NUMBERS live on the gapping ladder,
  // where each rung is badged measured vs estimated; prose stays
  // number-free so an estimate never reads like a promise.
  let gappingNote =
    primary === 'mini-driver'
      ? `A mini-driver sits just below your driver in distance — your next club below should keep an even step down from there.`
      : `This ${fwClass} sits a comfortable step below your driver, and the next club below it should keep an even step down toward your irons.`;

  // Near-boundary candor: discrete club classes need a decision gate
  // somewhere, but a player within ~3 mph of it shouldn't read the pick as
  // gospel. Say it out loud — same honesty rule as the gap ladder.
  if (primary === 'fairway-wood' && Math.abs(fw.gateMarginMph) <= 3) {
    gappingNote +=
      fw.fwClass === '3-wood'
        ? ` (You're right on the 3-wood/4-wood line — either works. The 3-wood buys a few yards; a 4-wood launches noticeably easier off the deck.)`
        : ` (You're right on the 3-wood/4-wood line — either works. The 4-wood is the easier launch; take the 3-wood if you want the extra distance and mostly hit it from a tee.)`;
  }

  return {
    primary,
    alternative,
    reason,
    targetLoftPrimary: primary === 'mini-driver' ? miniLoft : fw.loft,
    targetLoftAlt,
    gappingNote,
    fwClass,
    aoa: { degUsed: aoa.deg, source: aoa.source },
  };
}

const HARD_FILTER = -999;

/**
 * Score a catalog club for a player at a target loft. Returns HARD_FILTER if
 * the club can't be set to the target loft (so it's excluded). Otherwise it
 * mirrors the driver-fit philosophy: speed-range fit, forgiveness matched to
 * handicap, launch matched to speed, and draw/fade bias for the player's miss.
 */
export function scoreClub(club: ClubEntry, profile: SwingProfile, targetLoft: number): number {
  if (!canCoverLoft(club, targetLoft, 0.75)) return HARD_FILTER;

  const speed = profile.clubSpeedMph;
  const hcp = profile.handicap ?? 'mid_8to14';
  let s = 0;

  // ─── Speed-range fit ──────────────────────────────────────────────
  if (speed >= club.speedMinMph && speed <= club.speedMaxMph) s += 12;
  else if (speed < club.speedMinMph - 5 || speed > club.speedMaxMph + 5) s -= 18;
  else s -= 6;

  // ─── Forgiveness matched to handicap ──────────────────────────────
  const wantsMaxForgiveness = hcp === 'high_21plus' || hcp === 'highMid_15to20';
  const wantsPlayers = hcp === 'scratch_plus' || hcp === 'low_1to7';
  if (wantsMaxForgiveness) {
    if (club.forgivenessTier >= 4) s += 12;
    else if (club.forgivenessTier <= 2) s -= 14; // players'/low-spin punishes mishits
  } else if (wantsPlayers) {
    if (club.forgivenessTier <= 3) s += 6; // can handle (and prefer) workability
    if (club.family === 'low-spin' || club.family === 'players') s += 5;
  } else {
    // mid handicap — versatile/forgiving sweet spot
    if (club.forgivenessTier >= 3 && club.forgivenessTier <= 4) s += 8;
  }

  // ─── Launch matched to speed ──────────────────────────────────────
  // Slower players need help getting woods up off the deck; faster players
  // benefit from flatter, lower-spin flight.
  if (speed < 90) {
    if (club.launchChar === 'high' || club.launchChar === 'mid-high') s += 8;
    if (club.launchChar === 'low') s -= 10;
    if (club.spinChar === 'low') s -= 4;
  } else if (speed >= 105) {
    if (club.launchChar === 'low' || club.launchChar === 'low-mid') s += 6;
    if (club.spinChar === 'low' || club.spinChar === 'low-mid') s += 6;
  }

  // ─── Draw / fade bias for the player's miss ───────────────────────
  if (profile.needsDrawBias) {
    if (club.drawBiasBuiltIn) s += 12;
    else if (club.drawBiasAvailable) s += 4;
  }
  if (profile.needsFadeBias && club.drawBiasBuiltIn) s -= 12;

  // Slight tidiness: prefer a club that hits the target with minimal hosel
  // contortion (less extreme adjustment = a cleaner, on-spec setup).
  const setting = settingForLoft(club, targetLoft, 0.75);
  if (setting) s -= Math.abs(setting.adjustment); // up to ~2 points

  return s;
}

export interface ClubPick {
  club: ClubEntry;
  /** How to set it to the target loft: stamped loft + hosel adjustment. */
  stampedLoft: number;
  adjustment: number;
  score: number;
}

/** Greedy brand-diverse top-N (mirrors the driver head logic). */
function pickBrandDiverse(scored: ClubPick[], limit: number): ClubPick[] {
  const out: ClubPick[] = [];
  const brands = new Set<string>();
  for (const p of scored) {
    if (out.length >= limit) break;
    if (brands.has(p.club.brand)) continue;
    out.push(p);
    brands.add(p.club.brand);
  }
  for (const p of scored) {
    if (out.length >= limit) break;
    if (out.includes(p)) continue;
    out.push(p);
  }
  return out.slice(0, limit);
}

function rankPool(pool: ClubEntry[], profile: SwingProfile, targetLoft: number, limit = 3): ClubPick[] {
  const scored = pool
    .map((club) => {
      const score = scoreClub(club, profile, targetLoft);
      const setting = settingForLoft(club, targetLoft, 0.75);
      return score <= HARD_FILTER || !setting
        ? null
        : { club, stampedLoft: setting.stamped, adjustment: setting.adjustment, score };
    })
    .filter((x): x is ClubPick => x !== null);
  // Ties ordered by a neutral, profile-seeded key (ties.ts), never by where a
  // club sits in the catalog file.
  const key = `${Math.round(profile.clubSpeedMph)}|${profile.handicap ?? ''}|${targetLoft}`;
  return pickBrandDiverse(sortByScoreNeutral(scored, (x) => x.club.id, key), limit);
}

export interface TopSlotFit {
  decision: TopSlotDecision;
  /** Recommended picks for the primary sub-type (brand-diverse top 3). */
  primaryPicks: ClubPick[];
  /** A small set for the flagged alternative sub-type, so the user can compare. */
  alternativePicks: ClubPick[];
}

/** Fit the top slot end-to-end: decide sub-type, then rank catalog clubs. */
export function fitTopSlot(profile: SwingProfile): TopSlotFit {
  const decision = decideTopSlot(profile);
  const woods = allClubs().filter((c) => c.category === 'fairway-wood');
  const minis = woods.filter((c) => c.subType === 'mini-driver');
  const fws = woods.filter((c) => c.subType !== 'mini-driver');

  const poolFor = (t: TopSlotType) => (t === 'mini-driver' ? minis : fws);
  return {
    decision,
    primaryPicks: rankPool(poolFor(decision.primary), profile, decision.targetLoftPrimary, 3),
    alternativePicks: rankPool(poolFor(decision.alternative), profile, decision.targetLoftAlt, 2),
  };
}

// ─── Shared utility: map a wood loft to its conventional name ─────────────

/**
 * Conventional name for a fairway-wood / high-loft-wood at a given loft.
 * Golfers know woods by NUMBER, not loft — most have no idea a 24° wood
 * is a 9-wood. We display both ("9-wood (24°)") so the name matches what
 * the player calls it and the loft is there for the spec-curious.
 *
 *   ≤ 13.5°  → strong 3-wood (rare, tour-only)
 *   14-15.5° → 3-wood
 *   16-17.5° → 4-wood
 *   18-19°   → 5-wood
 *   20-22.5° → 7-wood
 *   23-25°   → 9-wood
 *   26-27°   → 11-wood (rare)
 *   28°+     → 13-wood (very rare; usually replaced by a hybrid)
 */
export function woodNameFromLoft(loft: number): string {
  if (loft <= 13.5) return 'strong 3-wood';
  if (loft <= 15.5) return '3-wood';
  if (loft <= 17.5) return '4-wood';
  if (loft <= 19) return '5-wood';
  if (loft <= 22.5) return '7-wood';
  if (loft <= 25) return '9-wood';
  if (loft <= 27) return '11-wood';
  return '13-wood';
}

/** Conventional hybrid name at a given loft — golfers name hybrids for the
 *  iron they replace (3-hybrid ≈ 19°, 4-hybrid ≈ 22°, 5-hybrid ≈ 25°). */
export function hybridNameFromLoft(loft: number): string {
  if (loft <= 18) return '2-hybrid';
  if (loft <= 20) return '3-hybrid';
  if (loft <= 23) return '4-hybrid';
  if (loft <= 26) return '5-hybrid';
  if (loft <= 29) return '6-hybrid';
  return '7-hybrid';
}

// ─── Secondary slots (between top slot and longest iron) ──────────

/**
 * Longest playable iron by handicap band, in degrees of loft.
 *   high_21plus   → 7-iron (~30°)   — anything longer than a 7i is too hard to launch
 *   highMid_15to20→ 6-iron (~27°)
 *   mid_8to14     → 5-iron (~24°)
 *   low_1to7      → 4-iron (~22°)
 *   scratch_plus  → 4-iron (~22°)
 *
 * These are "modern strong-loft" PW-43° benchmarks, NOT classic lofts. We use
 * loft (not "5-iron" string) downstream so the carry math stays consistent
 * across handicap bands.
 */
const LONGEST_IRON_BY_HCP: Record<string, { loftDeg: number; label: string }> = {
  high_21plus: { loftDeg: 30, label: '7-iron' },
  highMid_15to20: { loftDeg: 27, label: '6-iron' },
  mid_8to14: { loftDeg: 24, label: '5-iron' },
  low_1to7: { loftDeg: 22, label: '4-iron' },
  scratch_plus: { loftDeg: 22, label: '4-iron' },
};

/** Default if handicap is unknown — assume a 5-iron is the longest. */
const DEFAULT_LONGEST_IRON = { loftDeg: 24, label: '5-iron' };

/** Loft (modern strong-loft benchmark) for a player-REPORTED longest iron.
 *  Extends LONGEST_IRON_BY_HCP's scale down to the 3-iron for the players
 *  who actually carry one. */
const IRON_LOFT_BY_LABEL: Record<string, number> = {
  '3-iron': 20,
  '4-iron': 22,
  '5-iron': 24,
  '6-iron': 27,
  '7-iron': 30,
};

/**
 * The longest iron the gap chain bottoms out at. The player's reported iron
 * (knownCarries.longestIron) beats the handicap-table assumption — they know
 * what's in their bag better than our stereotype does.
 */
export function longestIronSpec(profile: SwingProfile): { loftDeg: number; label: string } {
  const reported = profile.knownCarries?.longestIron;
  if (reported && IRON_LOFT_BY_LABEL[reported] !== undefined) {
    return { loftDeg: IRON_LOFT_BY_LABEL[reported], label: reported };
  }
  const hcp = profile.handicap ?? 'mid_8to14';
  return LONGEST_IRON_BY_HCP[hcp] ?? DEFAULT_LONGEST_IRON;
}

/** Typical loft of each club the intake offers for the slot below the
 *  driver, used when the player gives the type but not the loft. */
const TOP_CLUB_LOFT: Record<string, number> = { '3-wood': 15, '5-wood': 18, '7-wood': 21, 'mini-driver': 12 };

/**
 * The player's reported carries that can anchor the carry model: the club
 * below the driver (only when its loft or type is known, since a carry means
 * nothing without the club it belongs to) and the longest iron.
 */
export function carryAnchors(profile: SwingProfile): { top?: CarryAnchor & { name: string }; iron?: CarryAnchor } {
  const known = profile.knownCarries;
  const out: { top?: CarryAnchor & { name: string }; iron?: CarryAnchor } = {};
  const below = profile.currentTopOfBag?.belowDriver;
  const loft = below?.loftDeg ?? TOP_CLUB_LOFT[(below?.type ?? '').toLowerCase()];
  if (isPlausibleCarry(known?.topSlotCarryYds) && typeof loft === 'number' && loft > 0) {
    out.top = { carry: known!.topSlotCarryYds!, loftDeg: loft, family: 'wood', name: below?.type || `${loft}° wood` };
  }
  if (isPlausibleCarry(known?.longestIronCarryYds)) {
    out.iron = { carry: known!.longestIronCarryYds!, loftDeg: longestIronSpec(profile).loftDeg, family: 'iron' };
  }
  return out;
}

/** The speed the gap math runs at for this player (see calibratedGapSpeed). */
export function gapSpeedFor(profile: SwingProfile): number {
  const a = carryAnchors(profile);
  return calibratedGapSpeed(profile.clubSpeedMph, profile.knownCarries, [a.top, a.iron].filter((x): x is CarryAnchor => !!x));
}

/** Driver carry for the gap ladder: the reported one, else from the gap speed. */
export function driverCarryFor(profile: SwingProfile): number {
  return isPlausibleCarry(profile.knownCarries?.driverCarryYds)
    ? profile.knownCarries!.driverCarryYds!
    : estimateDriverCarry(gapSpeedFor(profile));
}

/**
 * Sizing rules for the secondary section.
 *
 * A standard 14-club bag has exactly TWO spots between the driver and the
 * longest iron: top slot (3-wood / 4-wood / mini) plus ONE additional
 * fairway-wood-or-hybrid. The 4-iron-slot decision is a separate
 * call — it picks the TYPE of the longest iron, not an additional club.
 *
 *   14 = driver + 4 wedges (LW/SW/GW/PW) + putter + 4-9 irons (6) = 12 fixed
 *   →   2 spots for top-of-bag clubs
 *
 * So we cap secondary fillers at 1. If the carry span is small enough that
 * the top slot already feeds the longest iron, we recommend zero fillers
 * (the player runs driver + top-slot + iron-set, freeing a slot for an
 * extra wedge or a backup club).
 */
const NO_FILLER_MAX_SPAN = IDEAL_GAP_YDS + 4;       // ~17 yds → no filler needed

export type SecondarySlotType = 'fairway-wood' | 'hybrid';

export interface SecondarySlotDecision {
  /** 1-indexed position from the top (1 = nearest to the top slot). */
  position: number;
  type: SecondarySlotType;
  /** Loft target (degrees) the filler should be set to. */
  targetLoft: number;
  /** Carry yards this slot should hit. */
  targetCarry: number;
  /** Player-facing reason — referenced in the rationale. */
  reason: string;
}

export interface SecondarySlotsResult {
  /** Number of filler clubs we recommend between top slot and longest iron. */
  numSlots: number;
  /** Per-slot pick: decision + brand-diverse catalog options. */
  slots: Array<{ decision: SecondarySlotDecision; picks: ClubPick[] }>;
  /** The longest iron we're gapping down to (assumed by handicap). */
  longestIron: { loftDeg: number; label: string; carry: number };
  /** Cached top-slot carry so the gapping ladder is self-describing. */
  topSlotCarry: number;
  /** Where that carry comes from: the player's own number for this very
   *  club, their current club's number converted to this club's loft, or
   *  the model. */
  topSlotCarryFrom?:
    | { kind: 'reported' }
    | { kind: 'converted'; club: string; loftDeg: number; carry: number }
    | { kind: 'estimated' };
  /** Yards from top slot down to longest iron — the total span we're filling. */
  carrySpan: number;
  /** Two-filler alternative, surfaced when the standard one-filler layout
   *  leaves a wide gap (span/2 above the mid-bag tolerance). The trade-off
   *  is explicit: the second filler costs a wedge (4 → 3) in a 14-club bag.
   *  The player chooses; the standard layout stays the recommendation. */
  expandedOption?: {
    /** Player-facing explanation of the 14-club trade-off. */
    tradeoff: string;
    /** Widest gap in the standard one-filler layout (what they'd live with). */
    maxGapStandard: number;
    /** Widest gap with two fillers (what the trade buys them). */
    maxGapExpanded: number;
    slots: Array<{ decision: SecondarySlotDecision; picks: ClubPick[] }>;
  };
}

/**
 * Pick fairway-wood vs hybrid for a filler slot. The choice is driven by
 * speed (slower players need launch help — hybrid wins), handicap (higher =
 * favour hybrid forgiveness), proximity to the longest iron (the LAST filler
 * is almost always a hybrid because it has to flow into the irons), and the
 * top-slot type (if you're carrying a mini-driver up top, the very next slot
 * is usually a fairway wood so you have a deck-usable wood in the bag).
 */
function pickSecondaryType(
  profile: SwingProfile,
  position: number,
  numSlots: number,
  topSlotType: TopSlotType
): { type: SecondarySlotType; reason: string } {
  const speed = profile.clubSpeedMph;
  const hcp = profile.handicap ?? 'mid_8to14';
  const isFirstFiller = position === 1;
  // "Solo" = this filler is the ONLY one (numSlots === 1). After the 14-
  // club budget cap solo is the common case, so the precedence below
  // treats it specifically: the player needs a wood SOMEWHERE if the top
  // slot is tee-only or a mini; otherwise default to hybrid so it flows
  // into the iron set.
  const isSolo = numSlots === 1;
  const isLastButNotSolo = !isSolo && position === numSlots;

  // Rule 1: top slot resolved to a mini-driver (tee-biased, hard off the
  // deck). The first filler MUST be a wood so the player has a deck-usable
  // wood somewhere. Beats the "flow-into-irons" default.
  if (isFirstFiller && topSlotType === 'mini-driver') {
    return {
      type: 'fairway-wood',
      reason: `Fairway wood — your mini-driver is tee-biased, so this slot gives you a wood you can use off the deck and to attack par 5s.`,
    };
  }

  // Rule 2: the player explicitly said TOP SLOT is tee-only. Same logic
  // as rule 1 — the player needs a deck-usable wood, and a wood here is
  // the only place to get one in a 14-club budget.
  if (isFirstFiller && profile.topSlotUse === 'tee') {
    return {
      type: 'fairway-wood',
      reason: `Fairway wood — your top slot is dedicated to tee shots, so this slot gives you a wood you can hit off the deck and into greens.`,
    };
  }

  // Rule 3: this filler is the LAST in a multi-filler chain (i.e. there
  // was another filler above it). Only fires when numSlots > 1 — with
  // the 14-club cap that's unreachable today, but the rule is preserved
  // in case the cap loosens later (e.g. a "more clubs" mode).
  if (isLastButNotSolo) {
    return {
      type: 'hybrid',
      reason: `Hybrid — sits right above your longest iron, so it flows into the iron set with a similar launch and landing window.`,
    };
  }

  // Rule 4: slow speed favours a hybrid in this slot (launch help).
  if (speed < 90) {
    return {
      type: 'hybrid',
      reason: `Hybrid — at ${speed} mph, a hybrid launches higher and lands softer than a fairway wood from the same loft.`,
    };
  }

  // Rule 5: higher handicap → hybrid for forgiveness + iron-like flight.
  if (hcp === 'high_21plus' || hcp === 'highMid_15to20') {
    return {
      type: 'hybrid',
      reason: `Hybrid — easier to launch, more forgiving on off-center strikes, and lands softer than a same-loft fairway wood.`,
    };
  }

  // Default for a solo filler with adequate speed + lower handicap. With
  // only one slot to fill, hybrid wins on "flow into the irons" — the
  // top slot already gives the player a long-distance wood option.
  return {
    type: 'hybrid',
    reason: `Hybrid — your top slot already covers the distance-wood role, so this slot is best as a forgiving long-iron replacement that lands soft on greens.`,
  };
}

/**
 * Decide how many secondary slots a player needs, and per slot pick a type
 * (FW or hybrid), a target loft and a target carry. Pure math — no catalog
 * scoring; fitSecondarySlots wires it to the catalog.
 */
export function decideSecondarySlots(
  profile: SwingProfile,
  topSlotCarry: number,
  topSlotType: TopSlotType,
  /** The top-slot club's loft: a filler never gets less loft than the club
   *  above it. */
  topSlotLoft?: number
): Omit<SecondarySlotsResult, 'slots' | 'expandedOption'> & {
  decisions: SecondarySlotDecision[];
  /** Decisions for the two-filler trade-off layout, present only when the
   *  standard layout leaves a wide gap. fitSecondarySlots adds picks. */
  expandedDecisions?: SecondarySlotDecision[];
} {
  const gapSpeed = gapSpeedFor(profile);
  const ironSpec = longestIronSpec(profile);
  // The player's reported longest-iron carry anchors the bottom of the span;
  // without it we estimate from loft.
  const longestIronCarry = isPlausibleCarry(profile.knownCarries?.longestIronCarryYds)
    ? profile.knownCarries!.longestIronCarryYds!
    : estimateClubCarry(gapSpeed, ironSpec.loftDeg, 'iron');
  const carrySpan = Math.max(0, topSlotCarry - longestIronCarry);

  // Even-spacing layout builder: (n+1) intervals of carrySpan/(n+1) yards.
  const layoutFor = (n: number): SecondarySlotDecision[] => {
    const gap = carrySpan / (n + 1);
    const out: SecondarySlotDecision[] = [];
    for (let i = 1; i <= n; i++) {
      const targetCarry = Math.round(topSlotCarry - gap * i);
      const { type, reason } = pickSecondaryType(profile, i, n, topSlotType);
      const family = type === 'fairway-wood' ? 'wood' : 'hybrid';
      const above = i === 1 ? topSlotLoft : out[i - 2]?.targetLoft;
      // Lofts step up down the bag: never less loft than the club above.
      // When the guard lifts the loft, the carry follows the model.
      const fromCarry = loftForTargetCarry(gapSpeed, targetCarry, family);
      const lifted = above !== undefined && fromCarry <= above;
      const targetLoft = lifted ? above + 1 : fromCarry;
      out.push({ position: i, type, targetLoft, targetCarry: lifted ? estimateClubCarry(gapSpeed, targetLoft, family) : targetCarry, reason });
    }
    return out;
  };

  // 14-club budget: max ONE filler in the standard (4-wedge) bag. Below the
  // no-filler threshold the top slot already feeds the iron set.
  const numSlots = carrySpan <= NO_FILLER_MAX_SPAN ? 0 : 1;
  const decisions = layoutFor(numSlots);

  // When one filler still leaves a wide mid-bag gap, compute the two-filler
  // alternative. It's a trade-off (the second filler costs a wedge), so it
  // rides along as an OPTION — the standard layout stays the recommendation.
  const expandedDecisions =
    numSlots === 1 && maxGapWithFillers(carrySpan, 1) > GAP_BANDS['mid-bag'].wideAbove
      ? layoutFor(2)
      : undefined;

  return {
    numSlots,
    longestIron: { loftDeg: ironSpec.loftDeg, label: ironSpec.label, carry: longestIronCarry },
    topSlotCarry,
    carrySpan,
    decisions,
    expandedDecisions,
  };
}

/**
 * Fit the secondary slots end-to-end: decide count + types, then for each
 * slot rank brand-diverse catalog picks at the target loft. Returns an empty
 * slots[] when the carry span is small enough that no filler is warranted
 * (e.g. fast, low-handicap player whose top slot already feeds a 4-iron).
 */
export function fitSecondarySlots(
  profile: SwingProfile,
  topSlot: TopSlotFit
): SecondarySlotsResult {
  // The top-slot carry is for the RECOMMENDED club at its loft. The player's
  // reported carry belongs to the club they carry now: when its loft (or
  // type) is known it is converted to the recommended loft along the model's
  // slope, anchored on their own number; the same club keeps it exactly.
  // Without the current club's loft a carry can't be placed, so the model
  // carries the slot and the reported number is shown beside it.
  const gapSpeed = gapSpeedFor(profile);
  const topPrimary = topSlot.primaryPicks[0];
  const topLoft = topPrimary
    ? topPrimary.stampedLoft + topPrimary.adjustment
    : topSlot.decision.targetLoftPrimary;
  const topFamily = 'wood'; // a mini-driver carries like a wood
  const anchor = carryAnchors(profile).top;
  const modelTop = estimateClubCarry(gapSpeed, topLoft, topFamily);
  const topSlotCarry = anchor
    ? Math.round(anchor.carry + modelTop - estimateClubCarry(gapSpeed, anchor.loftDeg, 'wood'))
    : modelTop;
  const topSlotCarryFrom: SecondarySlotsResult['topSlotCarryFrom'] = anchor
    ? anchor.loftDeg === topLoft
      ? { kind: 'reported' }
      : { kind: 'converted', club: anchor.name, loftDeg: anchor.loftDeg, carry: anchor.carry }
    : { kind: 'estimated' };

  const plan = decideSecondarySlots(profile, topSlotCarry, topSlot.decision.primary, topLoft);
  const hybrids = allClubs().filter((c) => c.category === 'hybrid');
  const woods = allClubs().filter(
    (c) => c.category === 'fairway-wood' && c.subType !== 'mini-driver'
  );

  const rankSlot = (decision: SecondarySlotDecision) => {
    const pool = decision.type === 'fairway-wood' ? woods : hybrids;
    const picks = rankPool(pool, profile, decision.targetLoft, 3);
    return { decision, picks };
  };

  const slots = plan.decisions.map(rankSlot);

  // Two-filler trade-off, when the standard layout leaves a wide gap. Only
  // surfaced if BOTH expanded slots find catalog picks — an option with an
  // empty slot isn't actionable.
  let expandedOption: SecondarySlotsResult['expandedOption'];
  if (plan.expandedDecisions) {
    const expandedSlots = plan.expandedDecisions.map(rankSlot);
    if (expandedSlots.every((s) => s.picks.length > 0)) {
      const maxGapStandard = Math.round(maxGapWithFillers(plan.carrySpan, 1));
      const maxGapExpanded = Math.round(maxGapWithFillers(plan.carrySpan, 2));
      expandedOption = {
        tradeoff:
          `A 14-club bag gives you two spots above your irons, and the standard setup spends ` +
          `the second on a 4th wedge. Adding this second filler instead tightens your longest ` +
          `gap from ~${maxGapStandard} to ~${maxGapExpanded} yards — the cost is playing 3 wedges. ` +
          `Worth it if long approach shots hurt you more than partial wedge shots do.`,
        maxGapStandard,
        maxGapExpanded,
        slots: expandedSlots,
      };
    }
  }

  return {
    numSlots: plan.numSlots,
    slots,
    longestIron: plan.longestIron,
    topSlotCarry: plan.topSlotCarry,
    topSlotCarryFrom,
    carrySpan: plan.carrySpan,
    expandedOption,
  };
}

// ─── The long-iron slot ("4-iron spot") ───────────────────────────

/**
 * The four candidate club types for the longest-iron slot. Loft is held
 * constant (from LONGEST_IRON_BY_HCP); only the TYPE differs:
 *
 *   long-iron      — a traditional long iron from the player's set. Hardest
 *                    to launch, lowest forgiveness, most workable.
 *   utility-iron   — hollow-body / driving iron. Iron-like flight + look,
 *                    but appreciably easier to launch than a true long iron.
 *   hybrid         — wood-like body. Easiest to launch from any lie, most
 *                    forgiving, but rounder / higher flight than an iron.
 *   high-loft-wood — 9-wood / 7-wood (a 24°-ish fairway wood). The most
 *                    forgiving and highest-launching option; ideal for
 *                    slower / higher-handicap players or for very rough lies.
 */
export type LongIronSlotType = 'long-iron' | 'utility-iron' | 'hybrid' | 'high-loft-wood';

export interface LongIronSlotDecision {
  /** The recommended type for this slot. */
  type: LongIronSlotType;
  /** The 2nd-best type, surfaced so the player can compare alternatives. */
  alternativeType: LongIronSlotType;
  /** Loft target this slot should hit, in degrees. From LONGEST_IRON_BY_HCP. */
  targetLoft: number;
  /** Human label for the slot ("4-iron", "5-iron", etc.). */
  ironLabel: string;
  /** Conventional wood name for the slot loft (e.g. "7-wood", "9-wood").
   *  Always populated so the UI can render it whenever it discusses the
   *  high-loft-wood option — even when the recommended type isn't a wood. */
  woodName: string;
  /** Player-facing reason for the primary type pick. */
  reason: string;
  /** Note shown when type === 'long-iron' (we don't catalog iron sets, so
   *  picks[] is empty and the UI renders this instead). */
  longIronNote: string;
}

export interface LongIronSlotFit {
  decision: LongIronSlotDecision;
  /** Brand-diverse top picks for the primary type. Empty when the type is
   *  'long-iron' since we don't catalog iron sets. */
  picks: ClubPick[];
  /** A small set for the alternative type so the user can compare. Empty
   *  when alternativeType === 'long-iron'. */
  alternativePicks: ClubPick[];
}

/**
 * Pick primary + alternative type for the long-iron slot. Driven by speed,
 * handicap, and spin profile — players who don't generate enough launch or
 * forgiveness to use a long iron well get routed to a hybrid or 9-wood.
 *
 * Speed dominates because launch is the gate: a 4-iron at 22° is unplayable
 * for a 78 mph swing regardless of handicap. Handicap then differentiates
 * among the launchable options (utility iron vs hybrid vs wood).
 */
function pickLongIronType(profile: SwingProfile): {
  primary: LongIronSlotType;
  alternative: LongIronSlotType;
  reason: string;
} {
  const speed = profile.clubSpeedMph;
  const hcp = profile.handicap ?? 'mid_8to14';
  const lowSpin = profile.spinCategory === 'low';
  // High-loft-wood is only a realistic option when the slot loft is in
  // catalog range (≤25° → 9-wood or 7-wood). Above that we'd be
  // recommending an 11-wood or higher, which isn't a practical bag club
  // for most players — route to hybrid alternatives instead.
  const ironSpec = longestIronSpec(profile);
  const woodViable = ironSpec.loftDeg <= 25;
  const wood = woodNameFromLoft(ironSpec.loftDeg);

  // Rule 1: low-speed players get the most forgiving / highest-launching
  // option. Long irons and even utility irons are gated by launch — slow
  // swings can't elevate a 22°-ish iron well.
  if (speed < 85) {
    if (woodViable) {
      return {
        primary: 'high-loft-wood',
        alternative: 'hybrid',
        reason: `At ${speed} mph, a ${wood} launches noticeably higher and lands softer than a hybrid at the same loft — much easier to elevate than a long iron or utility iron.`,
      };
    }
    // Slot loft too high for a realistic wood — hybrid wins, no wood alt.
    return {
      primary: 'hybrid',
      alternative: 'utility-iron',
      reason: `At ${speed} mph, a hybrid is the easiest-to-launch option for this slot. A wood-shaped club at this loft is too unusual (11-wood or higher) to be a practical recommendation.`,
    };
  }

  // Rule 2: high handicap → forgiveness first. Hybrid is the modern default
  // for replacing a long iron; high-loft wood is the alternative when viable.
  if (hcp === 'high_21plus') {
    return {
      primary: 'hybrid',
      alternative: woodViable ? 'high-loft-wood' : 'utility-iron',
      reason: woodViable
        ? `A hybrid in this slot is much easier to hit cleanly than a long iron — wider sole, higher MOI, easier launch. If you want even more help on full-distance shots, a ${wood} goes one step further.`
        : `A hybrid in this slot is much easier to hit cleanly than a long iron — wider sole, higher MOI, easier launch.`,
    };
  }

  // Rule 3: high-mid handicap → hybrid still wins; a forgiving utility iron
  // or a wood is a reasonable alternative.
  if (hcp === 'highMid_15to20') {
    return {
      primary: 'hybrid',
      alternative: woodViable ? 'high-loft-wood' : 'utility-iron',
      reason: `A hybrid launches more easily and is more forgiving than a long iron, without giving up much workability for your level.`,
    };
  }

  // Rule 4: mid handicap → hybrid is the safer pick; utility iron offers a
  // tighter look + flatter flight for players who shape their long irons well.
  if (hcp === 'mid_8to14') {
    // If the player has a low-spin profile they'll struggle to elevate even a
    // utility iron — push them toward hybrid more decisively.
    if (lowSpin) {
      return {
        primary: 'hybrid',
        alternative: woodViable ? 'high-loft-wood' : 'utility-iron',
        reason: woodViable
          ? `Your low-spin / lower-launch profile means a hybrid will hold greens far better than a long iron or utility iron at this loft. A ${wood} is the next step up in launch if you want it.`
          : `Your low-spin / lower-launch profile means a hybrid will hold greens far better than a long iron or utility iron at this loft.`,
      };
    }
    return {
      primary: 'hybrid',
      alternative: 'utility-iron',
      reason: `A hybrid is the safer, more forgiving long-iron replacement at your level. If you strike it well and want a tighter, iron-like flight, a utility (driving) iron is the alternative.`,
    };
  }

  // Rule 5: low handicap → utility iron preserves the iron flight + look,
  // and you have the ball-striking to handle it. Hybrid still as alternative.
  if (hcp === 'low_1to7') {
    return {
      primary: 'utility-iron',
      alternative: 'hybrid',
      reason: `A utility (driving) iron gives you iron-shape control, a flatter penetrating flight, and far easier launch than a true long iron, for a player who strikes it well. A hybrid is the more forgiving alternative.`,
    };
  }

  // Rule 6: scratch+ with the speed for it → a traditional long iron is
  // viable; many tour-style players still carry a 4-iron. Utility iron as a
  // very strong alternative.
  if (hcp === 'scratch_plus' && speed >= 105) {
    return {
      primary: 'long-iron',
      alternative: 'utility-iron',
      reason: `At your level and speed a traditional long iron is fully playable and gives you the most workability + flight control. A utility (driving) iron is the alternative if you want easier launch on cold mornings or off the deck.`,
    };
  }
  // Scratch+ but slower → utility iron, same reasoning as low_1to7.
  return {
    primary: 'utility-iron',
    alternative: 'hybrid',
    reason: `A utility (driving) iron gives you iron-shape control with appreciably easier launch than a true long iron. A hybrid is the forgiving alternative.`,
  };
}

/**
 * Apply the player's longIronPreference as an override on top of the baseline
 * speed+handicap rules. Returns the possibly-swapped types and an updated
 * reason that explains the override when it fired.
 *
 *  - 'forgiveness-first' upgrades a utility-iron / long-iron primary to a
 *    hybrid (the forgiving fit). Always applies — forgiveness has no gate.
 *  - 'control-first' upgrades a hybrid / high-loft-wood primary to a utility
 *    iron. **Gated by speed ≥85 mph** — slower players physically cannot
 *    launch a long-loft iron, so we leave the forgiving baseline in place
 *    and note the gating in the reason.
 *  - 'versatile' or absent → no change.
 */
function applyLongIronPreference(
  profile: SwingProfile,
  baseline: { primary: LongIronSlotType; alternative: LongIronSlotType; reason: string }
): { primary: LongIronSlotType; alternative: LongIronSlotType; reason: string } {
  const pref = profile.longIronPreference ?? 'versatile';
  if (pref === 'versatile') return baseline;

  const speed = profile.clubSpeedMph;

  if (pref === 'forgiveness-first') {
    // Already a forgiving primary → preference is satisfied, no swap.
    if (baseline.primary === 'hybrid' || baseline.primary === 'high-loft-wood') {
      return baseline;
    }
    // Baseline picked utility-iron or long-iron. Upgrade to hybrid.
    return {
      primary: 'hybrid',
      alternative: baseline.primary,
      reason:
        `Hybrid — you've said you want the most forgiving option in this slot, ` +
        `so we've upgraded from the ${labelForType(baseline.primary)} the speed+handicap ` +
        `rules would have picked. The ${labelForType(baseline.primary)} stays surfaced as the alternative.`,
    };
  }

  // pref === 'control-first'
  if (speed < 85) {
    // Launch gate fires: can't elevate a utility iron at this speed. Leave
    // the forgiving baseline but explain why we didn't honour the preference.
    return {
      ...baseline,
      reason:
        baseline.reason +
        ` (You asked for control-first, but at ${speed} mph a utility/long iron is too hard to launch reliably — the forgiving option above will actually give you more consistent results.)`,
    };
  }
  // Already a control-shaped primary → preference is satisfied, no swap.
  if (baseline.primary === 'utility-iron' || baseline.primary === 'long-iron') {
    return baseline;
  }
  // Baseline picked hybrid or high-loft-wood. Upgrade to utility-iron.
  return {
    primary: 'utility-iron',
    alternative: baseline.primary,
    reason:
      `Utility (driving) iron — you've said you want control over forgiveness in this slot, ` +
      `so we've upgraded from the ${labelForType(baseline.primary)} the speed+handicap rules ` +
      `would have picked. The ${labelForType(baseline.primary)} stays surfaced as the alternative.`,
  };
}

/** Decide the type, alternative, target loft, and reason for the long-iron
 *  slot. Pure logic — fitLongIronSlot wires it to the catalog. */
export function decideLongIronSlot(profile: SwingProfile): LongIronSlotDecision {
  const ironSpec = longestIronSpec(profile);
  const baseline = pickLongIronType(profile);
  const { primary, alternative, reason } = applyLongIronPreference(profile, baseline);

  const longIronNote =
    `For "${ironSpec.label}" the call here is to use the long iron that ships ` +
    `with your iron set — we don't recommend specific iron sets in this tool. ` +
    `The recommendation block above gives you the alternatives if you'd rather ` +
    `replace the long iron with a hybrid, utility iron, or 9-wood.`;

  return {
    type: primary,
    alternativeType: alternative,
    targetLoft: ironSpec.loftDeg,
    ironLabel: ironSpec.label,
    woodName: woodNameFromLoft(ironSpec.loftDeg),
    reason,
    longIronNote,
  };
}

/** Map a LongIronSlotType to the catalog pool we'd rank against. Returns an
 *  empty array for 'long-iron' (we don't catalog iron sets). */
function poolForLongIronType(type: LongIronSlotType): ClubEntry[] {
  if (type === 'long-iron') return [];
  if (type === 'utility-iron') return allClubs().filter((c) => c.category === 'utility-iron');
  if (type === 'hybrid') return allClubs().filter((c) => c.category === 'hybrid');
  // high-loft-wood: standard fairway woods (not minis) that can reach the
  // target loft. The rankPool's loft filter will narrow these to the actual
  // 9-wood-shaped options at 24°-ish.
  return allClubs().filter((c) => c.category === 'fairway-wood' && c.subType !== 'mini-driver');
}

/** Fit the long-iron slot end-to-end: decide type + alternative, then rank
 *  brand-diverse catalog picks for each. For type === 'long-iron' picks[]
 *  is empty and the caller renders decision.longIronNote instead.
 *
 *  Fallback: if the recommended type is NOT 'long-iron' but no catalog
 *  options cover the target loft (e.g. high-loft-wood at 27° for a high-
 *  handicap 6-iron slot — the catalog tops out below that), we promote the
 *  alternative to primary so the caller always has actionable picks. The
 *  decision text + reason update to reflect the swap. */
export function fitLongIronSlot(profile: SwingProfile): LongIronSlotFit {
  const decision = decideLongIronSlot(profile);
  const primaryPicks = rankPool(
    poolForLongIronType(decision.type),
    profile,
    decision.targetLoft,
    3
  );
  const altPicks = rankPool(
    poolForLongIronType(decision.alternativeType),
    profile,
    decision.targetLoft,
    2
  );

  // Swap if primary came up empty (catalog gap for that type at this loft)
  // and the alternative has options. Skip the swap when type === 'long-iron'
  // since "no picks" is the expected, correct outcome there.
  if (
    decision.type !== 'long-iron' &&
    primaryPicks.length === 0 &&
    altPicks.length > 0
  ) {
    const swapped: LongIronSlotDecision = {
      ...decision,
      type: decision.alternativeType,
      alternativeType: decision.type,
      reason:
        `No ${labelForType(decision.type)} in the catalog reaches ${decision.targetLoft}° for your ${decision.ironLabel} slot — ` +
        `the ${labelForType(decision.alternativeType)} alternative becomes the recommendation. ` +
        decision.reason,
    };
    return {
      decision: swapped,
      picks: altPicks,
      // After swap, the "alternative" pool is what was originally primary
      // (which we already know is empty at this loft). Pass through empty.
      alternativePicks: rankPool(
        poolForLongIronType(swapped.alternativeType),
        profile,
        swapped.targetLoft,
        2
      ),
    };
  }

  return {
    decision,
    picks: primaryPicks,
    alternativePicks: altPicks,
  };
}

/** Short human label for a LongIronSlotType — used inside swap-fallback
 *  reasoning so the player sees "no high-loft wood" rather than the enum. */
function labelForType(t: LongIronSlotType): string {
  if (t === 'high-loft-wood') return 'high-loft wood';
  if (t === 'utility-iron') return 'utility iron';
  if (t === 'long-iron') return 'long iron';
  return 'hybrid';
}
