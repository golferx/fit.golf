/**
 * Shaft fit engine — the standalone shaft tool's core.
 *
 * Scores every shaft in fit.golf's catalogs (shaftCatalog.ts: the aftermarket
 * and stock shafts). The driver fit (driverFit.ts) uses this engine too, so a
 * golfer's numbers get the same shaft answer on both pages.
 * Spec: docs/fitting/shaft-tool.md.
 *
 * Delivery-based matching:
 *   - weight targeting from speed + tempo
 *   - tempo-adjusted effective flex (shared with the driver flow)
 *   - torque vs transition (one credit at most)
 *   - the maker's launch/spin rating (else the tip) vs what spin, launch
 *     and descent need; kick point for launch only
 *   - resolved attack angle (measured / described / assumed prior — the
 *     same resolver as the driver + bag flows) sets the spin window
 *
 * Every pick returns reasons[] in fitter language — the tool's value is
 * the WHY, not just the ranking. The comparator reads the same specs and
 * says what they tend to mean, not what they will do.
 */

import {
  listShaftFamilies,
  listCurrentHeads,
  stockListing,
  type CurrentHead,
  type ShaftFamily,
  type ShaftWeightClass,
} from './shaftCatalog';
import {
  getEffectiveFlex,
  resolveAttackAngle,
  classifySpin,
  targetWeightWindow,
  getDescentTargets,
  apexCheck,
  SHAFT_SPEED_EDGES,
  type ResolvedAoA,
} from './fittingEngine';
import type { SwingProfile, StockShaftEntry, StockShaftOption } from './types';
import { sortByScoreNeutral, competitionRanks } from './ties';

export { targetWeightWindow };

// ─── Input / output shapes ──────────────────────────────────────────────────

export interface ShaftFitProfile {
  clubSpeedMph: number;
  tempo: 'smooth' | 'moderate' | 'aggressive';
  /** AoA inputs — resolved through the shared resolver. */
  attackAngleDeg?: number;
  attackAngleDesc?: string;
  handicap?: string;
  /** Spin character — the questionnaire path. Overridden by a measured
   *  backspinRpm when the player enters numbers / uploads a launch report. */
  spinCategory: 'low' | 'ok' | 'high';
  /** Measured launch-monitor numbers (direct-input / PDF path). When
   *  present they take precedence over the questionnaire estimates:
   *  backspinRpm → spinCategory via the shared classifier; attackAngleDeg
   *  resolves as 'measured'. launchAngle/ballSpeed are carried for display
   *  + future rules. */
  backspinRpm?: number;
  launchAngleDeg?: number;
  ballSpeedMph?: number;
  /** Measured descent (landing) angle and apex — ball-flight shape. Descent
   *  against its window decides the flight need when spin is in its window;
   *  apex is a cross-check, shown, never scored. */
  landingAngleDeg?: number;
  apexFt?: number;
  /** Ground firmness (the driver fit asks it): shifts the descent window. */
  ground?: 'firm' | 'soft';
  /** What the player wants to change. 'keep' = neutral. */
  launchGoal?: 'lower' | 'keep' | 'higher';
  spinGoal?: 'lower' | 'keep' | 'higher';
  /** Distance ↔ accuracy preference. 'accuracy' biases toward heavier,
   *  lower-torque, counterbalanced stability; 'distance' toward lighter,
   *  more-active profiles (accepting some dispersion). Supersedes the old
   *  dispersionPriority boolean (still honoured for back-compat). */
  priority?: 'distance' | 'balanced' | 'accuracy';
  dispersionPriority?: boolean;
  feelPreference?: 'smooth' | 'neutral' | 'stout';
  /** Typical shot shape — drives torque/flex RISK flags (a big two-way miss
   *  with an aggressive transition is the classic over-torque / too-soft
   *  signature). Not a verdict; surfaced as a flag with reasoning. */
  shotShape?: 'straight' | 'one-way' | 'two-way';
  /** Typical playing conditions — shifts the launch/spin TARGET:
   *  windy/firm → lower launch+spin; soft-cold / altitude → higher. */
  conditions?: 'windy' | 'calm' | 'soft-cold' | 'altitude';
  /** Current setup, for the assessment + comparator. */
  currentShaftId?: string;
  currentWeightClass?: string;
  currentFlex?: string;
  /** Current driver HEAD + stamped loft — optional CONTEXT (not a system
   *  fit). The head's own launch/spin character partly creates the flight
   *  the player sees, so it tempers the shaft pick; an adjustable hosel makes
   *  loft a free lever that's often the cheaper fix than a shaft swap. */
  currentHeadId?: string;
  currentLoftDeg?: number;
}

export interface RankedShaft {
  family: ShaftFamily;
  weightClass: ShaftWeightClass;
  flex: string;
  score: number;
  /** Triggered fit rules, in fitter language, strongest first. */
  reasons: string[];
  /** Other shaft families that scored exactly the same ("Brand Model"). */
  tiedWith?: string[];
  /** Place in the whole field scored, ties shared ("1=", "7="). */
  place: string;
}

export interface CurrentAssessment {
  family: ShaftFamily;
  weightClass: ShaftWeightClass;
  score: number;
  reasons: string[];
  /** Rank the current shaft would earn against the full field (1-based). */
  fieldRank: number;
}

export interface ShaftFitResult {
  picks: RankedShaft[];
  currentAssessment: CurrentAssessment | null;
  aoa: { degUsed: number; source: ResolvedAoA['source'] };
  dataAsks: string[];
  fieldSize: number;
  /** Plain-English inferences about likely shaft-fit problems and how the
   *  ranking responds — framed as RISK FLAGS with reasoning, not verdicts
   *  (single-snapshot data can't prove a wrong shaft; dispersion across a
   *  session is the real test). */
  riskFlags: string[];
  /** Present only when a current head was supplied. How the head's own
   *  launch/spin character and adjustable loft factor into the pick, plus
   *  whether the flight problem looks like a LOFT lever (cheap, sleeve) more
   *  than a shaft change — which surfaces the driver-fitter cross-link. */
  headContext: HeadContext | null;
}

export interface HeadContext {
  headId: string;
  model: string;
  loftDeg?: number;
  /** True when measured/declared flight + loft suggest clicking the sleeve is
   *  the cheaper first lever than buying a shaft. Drives the fitter link. */
  loftIsLikelyLever: boolean;
  /** Plain-English head/loft notes, shown alongside the risk flags. */
  notes: string[];
}

// ─── Bend profile ───────────────────────────────────────────────────────────

/** Tip stiffness tier 0-3 (soft→ultra-stiff), from the structured
 *  tipStiffness, else from the bend profile in words. Only an explicit tip
 *  reading counts: a stiffness word next to "tip" ("tip FIRM", "stiff tip",
 *  "active tip"), or a butt-to-tip resistance gauge. Anything else is unknown
 *  (neutral), so "Ultralightweight" or "softest in the middle" never reads as
 *  a tip. */
export function tipTier(wc: ShaftWeightClass): number | undefined {
  // Stock-shaft data says 'firm' / 'extra-firm' where the aftermarket data
  // says 'stiff' / 'ultra-stiff'; both mean the same tier.
  const map: Record<string, number> = { soft: 0, mid: 1, stiff: 2, firm: 2, 'ultra-stiff': 3, 'extra-firm': 3 };
  const tier = wc.tipStiffness ? map[String(wc.tipStiffness)] : undefined;
  if (tier !== undefined) return tier;
  const desc = (wc.bendProfileDescription ?? '').toLowerCase();
  if (!desc) return undefined;
  const after = desc.match(/\btip(?: section)?[:\s]+(ultra[- ]stiff|x-stiff|extra[- ]stiff|stiff|firm|medium|med|mid|soft)/);
  const before = desc.match(/\b(ultra[- ]stiff|stiff|firm|soft|softer|active) tip\b/);
  const word = after?.[1] ?? before?.[1];
  if (word) {
    if (/ultra|x-stiff|extra/.test(word)) return 3;
    if (/stiff|firm/.test(word)) return 2;
    if (/med|mid/.test(word)) return 1;
    return 0; // soft, softer, active
  }
  // A resistance gauge read butt to tip (1 = soft … 5 = stiff): the last number.
  const gauge = desc.match(/butt to tip:\s*((?:\d\+?\s*\/\s*)+\d\+?)/);
  if (gauge) {
    const t = parseInt(gauge[1].split('/').pop()!.trim(), 10);
    return t >= 5 ? 3 : t >= 4 ? 2 : t >= 3 ? 1 : 0;
  }
  return undefined;
}

/** Launch / spin ratings low → high as 0–4. */
const CHAR_RANK: Record<string, number> = { low: 0, 'low-mid': 1, mid: 2, 'mid-high': 3, high: 4 };

/** How high this shaft flies for the need at hand, 0 (lowest) to 4: the
 *  maker's spin rating for a spin need, its launch rating for a launch need,
 *  both for a flight need (the other rating stands in when one is missing).
 *  With no rating, the tip stands in: a stiff tip reads low, a soft tip high. */
export function flightRank(wc: ShaftWeightClass, what: 'spin' | 'launch' | 'flight'): { rank: number; from: 'maker' | 'tip' } | undefined {
  const l = wc.launchChar ? CHAR_RANK[wc.launchChar] : undefined;
  const sp = wc.spinChar ? CHAR_RANK[wc.spinChar] : undefined;
  const maker = what === 'spin' ? sp ?? l : what === 'launch' ? l ?? sp : l !== undefined && sp !== undefined ? (l + sp) / 2 : l ?? sp;
  if (maker !== undefined) return { rank: maker, from: 'maker' };
  const tip = tipTier(wc);
  if (tip !== undefined) return { rank: [3, 2, 1, 0.5][tip], from: 'tip' };
  return undefined;
}

// ─── Core scoring ───────────────────────────────────────────────────────────

interface ScoredCandidate {
  family: ShaftFamily;
  weightClass: ShaftWeightClass;
  flex: string;
  score: number;
  reasons: string[];
}

/** What a measured descent says the flight needs. Spin comes first: descent
 *  decides only when spin is inside its window. */
function descentNeed(p: ShaftFitProfile): { need: 'lower' | 'higher'; deg: number; lo: number; hi: number } | undefined {
  const deg = p.landingAngleDeg;
  if (deg === undefined || deg <= 0 || p.spinCategory !== 'ok') return undefined;
  // The shaft tool asks conditions, not ground: its "Windy / links / firm"
  // and "Soft / cold" answers are firm and soft ground.
  const ground = p.ground ?? (p.conditions === 'windy' ? 'firm' : p.conditions === 'soft-cold' ? 'soft' : undefined);
  const { lo, hi } = getDescentTargets(p.clubSpeedMph, ground);
  if (deg > hi) return { need: 'lower', deg, lo, hi };
  if (deg < lo) return { need: 'higher', deg, lo, hi };
  return undefined;
}

export function scoreShaftCandidate(
  family: ShaftFamily,
  wc: ShaftWeightClass,
  profile: ShaftFitProfile,
  head?: CurrentHead
): ScoredCandidate {
  const reasons: string[] = [];
  let score = 0;

  const speed = profile.clubSpeedMph;
  const flex = getEffectiveFlex(speed, profile.tempo);
  const flexCode = flexLetter(flex);
  const accuracyFirst = profile.priority === 'accuracy' || profile.dispersionPriority === true;
  const distanceFirst = profile.priority === 'distance';

  // ── Flex ─────────────────────────────────────────────────────────
  // Your flex scores best. Flex isn't standardised across makers, so one
  // step either side is allowed for less; further off is a compromise.
  const codes = flexCodes(wc.flexOptions);
  if (codes.has(flexCode)) {
    score += 18;
  } else {
    const near = neighbourFlexes(flexCode, speed).find((c) => codes.has(c));
    if (near) {
      score += 8;
      reasons.push(`No ${flex} in this weight; the nearest option is one step ${FLEX_STEPS.indexOf(near) > FLEX_STEPS.indexOf(flexCode) ? 'firmer' : 'softer'} (${near})`);
    } else {
      score -= 30;
      reasons.push(`No ${flex} option in this weight — would force a flex compromise`);
    }
  }

  // ── Weight targeting ─────────────────────────────────────────────
  const win = targetWeightWindow(speed, profile.tempo);
  const winMid = (win.lo + win.hi) / 2;
  if (wc.weightG >= win.lo && wc.weightG <= win.hi) {
    score += 20;
    reasons.push(
      `${wc.weightG} g sits in your ${win.lo}–${win.hi} g window for ${speed} mph with ${profile.tempo === 'aggressive' ? 'an' : 'a'} ${profile.tempo} transition`
    );
    // Within the window, accuracy leans to the heavier half (steadier),
    // distance to the lighter half (easier to swing fast).
    if (accuracyFirst && wc.weightG >= winMid) {
      score += 4;
      reasons.push('Toward the heavier end of your window — steadier for an accuracy-first build');
    } else if (distanceFirst && wc.weightG <= winMid) {
      score += 4;
      reasons.push('Toward the lighter end of your window — easier to swing fast');
    }
  } else {
    const dist = wc.weightG < win.lo ? win.lo - wc.weightG : wc.weightG - win.hi;
    score -= Math.min(25, dist * 2);
    if (dist > 5) {
      reasons.push(
        wc.weightG < win.lo
          ? `${wc.weightG} g runs light for your speed — easier to overwork on the way down`
          : `${wc.weightG} g runs heavy for your speed — harder to swing at your speed`
      );
    }
  }

  // ── Speed range fit (the maker's stated range) ───────────────────
  if (wc.speedMinMph !== undefined && wc.speedMaxMph !== undefined) {
    if (speed >= wc.speedMinMph && speed <= wc.speedMaxMph) score += 10;
    else if (speed < wc.speedMinMph - 10 || speed > wc.speedMaxMph + 10) score -= 18;
    else score -= 8;
  }

  // ── Tempo fit (the maker's stated tempo) ─────────────────────────
  if (wc.tempoFit?.includes(profile.tempo)) {
    score += 12;
    reasons.push(`Profile is built for ${profile.tempo === 'aggressive' ? 'an' : 'a'} ${profile.tempo} transition`);
  } else if (wc.tempoFit && wc.tempoFit.length > 0) {
    score -= 6;
  }

  // ── Torque ───────────────────────────────────────────────────────
  // At most one torque credit: low torque for an aggressive transition or
  // an accuracy priority, higher torque for a smooth transition.
  const tq = wc.torque;
  if (tq !== undefined) {
    if (profile.tempo === 'aggressive' && tq <= 3.5) {
      score += 10;
      reasons.push(`Low torque (${tq}°) resists twisting through a hard transition`);
    } else if (accuracyFirst && tq <= 3.2) {
      score += 6;
      reasons.push('Low-torque, stability-first build for your accuracy priority');
    } else if (profile.tempo === 'smooth' && tq >= 4) {
      score += 6;
      reasons.push(`Higher torque (${tq}°) gives the softer feel a smooth tempo tends to like`);
    }
    if (profile.tempo === 'aggressive' && tq >= 4.5) {
      score -= 10;
      reasons.push(`${tq}° torque is a lot of twist for an aggressive move`);
    }
  }

  // ── Flight: what your numbers need, against how the shaft flies ──
  // Spin first, then launch, then descent or conditions. How the shaft
  // flies is its maker's launch/spin rating, or its tip when unrated.
  const descent = descentNeed(profile);
  const need: { dir: 'lower' | 'higher'; what: 'spin' | 'launch' | 'flight'; why: string } | undefined =
    profile.spinCategory === 'high' ? { dir: 'lower', what: 'spin', why: 'your spin is high for your attack angle' }
    : profile.spinCategory === 'low' ? { dir: 'higher', what: 'spin', why: 'your spin is low for your attack angle' }
    : profile.spinGoal === 'lower' ? { dir: 'lower', what: 'spin', why: 'you asked for less spin' }
    : profile.spinGoal === 'higher' ? { dir: 'higher', what: 'spin', why: 'you asked for more spin' }
    : profile.launchGoal === 'lower' ? { dir: 'lower', what: 'launch', why: 'you asked for a lower launch' }
    : profile.launchGoal === 'higher' ? { dir: 'higher', what: 'launch', why: 'you asked for a higher launch' }
    : descent ? { dir: descent.need, what: 'flight', why: `your ${descent.deg}° descent is ${descent.need === 'lower' ? 'steeper' : 'flatter'} than the ${descent.lo}–${descent.hi}° window` }
    : profile.conditions === 'windy' ? { dir: 'lower', what: 'flight', why: 'you play in wind' }
    : profile.conditions === 'soft-cold' || profile.conditions === 'altitude' ? { dir: 'higher', what: 'flight', why: `you play ${profile.conditions === 'altitude' ? 'at altitude' : 'in soft or cold conditions'}` }
    : undefined;
  const fr = need ? flightRank(wc, need.what) : undefined;
  let flightFits = false;
  if (need && fr) {
    const noun = need.what === 'flight' ? 'flight' : need.what;
    const rated = fr.from === 'maker'
      ? `Its maker rates it ${need.what === 'spin' ? `${wc.spinChar ?? wc.launchChar} spin` : need.what === 'launch' ? `${wc.launchChar ?? wc.spinChar} launch` : [wc.launchChar && `${wc.launchChar} launch`, wc.spinChar && `${wc.spinChar} spin`].filter(Boolean).join(', ')}`
      : fr.rank <= 1 ? 'Firm tip section' : 'Soft tip section';
    const fits = need.dir === 'lower' ? fr.rank <= 1 : fr.rank >= 3;
    const against = need.dir === 'lower' ? fr.rank >= 3 : fr.rank <= 1;
    if (fits) {
      score += 12;
      flightFits = true;
      reasons.push(`${rated}: the ${need.dir} ${noun} you need (${need.why})`);
    } else if (against) {
      score -= 10;
      reasons.push(`${rated}: the opposite of the ${need.dir} ${noun} you need`);
    }
    // Kick point moves launch a little, never spin.
    if (need.what !== 'spin' && ((need.dir === 'lower' && wc.kickPoint === 'high') || (need.dir === 'higher' && wc.kickPoint === 'low'))) {
      score += 3;
    }
  }

  // ── Head tempering (CONTEXT, not a system fit) ───────────────────
  // A high-flight head makes a low-flight shaft the right lever, and the
  // reverse; when the head already flies the way you need, the shaft
  // doesn't need to double down (the loft/head is the better lever).
  if (head && need && flightFits) {
    const headLowFlight =
      head.launchChar === 'low' || head.launchChar === 'low-mid' ||
      head.spinChar === 'low' || head.spinChar === 'low-mid';
    const headHighFlight =
      head.launchChar === 'high' || head.launchChar === 'mid-high' ||
      head.spinChar === 'high' || head.spinChar === 'mid-high';
    if (need.dir === 'lower') {
      if (headHighFlight) {
        score += 4;
        reasons.push(`Your ${head.model} is a higher-flight head — a lower-flight shaft is the right shaft-side lever to bring it down`);
      } else if (headLowFlight) {
        score -= 2;
      }
    } else {
      if (headLowFlight) {
        score += 4;
        reasons.push(`Your ${head.model} is a lower-flight head — a higher-flight shaft helps add the height you want`);
      } else if (headHighFlight) {
        score -= 2;
      }
    }
  }

  // ── Feel / counterbalance ────────────────────────────────────────
  if (profile.feelPreference === 'stout' && wc.counterBalanced) {
    score += 5;
    reasons.push('Counterbalanced build gives the stout, handle-heavy feel you asked for');
  }
  if (profile.feelPreference === 'smooth' && wc.buttStiffness === 'soft') {
    score += 4;
  }

  return { family, weightClass: wc, flex, score, reasons };
}

/** A weight class's flex options as standard codes (L, A, R, S, X, TX), by
 *  exact match: "Senior" is A (never S or R), "TX" is TX (never X). Brand
 *  systems such as M5, T6 or ultra-flex don't map to a letter. */
function flexCodes(options: string[]): Set<string> {
  const map: Record<string, string> = { LADIES: 'L', L: 'L', SENIOR: 'A', A: 'A', R: 'R', S: 'S', X: 'X', TX: 'TX' };
  return new Set(options.map((o) => map[o.trim().toUpperCase()]).filter((c): c is string => !!c));
}

/** Flex codes softest → firmest, and the club-speed band each covers
 *  (the shared SHAFT_SPEED_EDGES; TX sits above X). */
const FLEX_STEPS = ['L', 'A', 'R', 'S', 'X', 'TX'];
const FLEX_BAND: Record<string, [number, number]> = {
  L: [0, SHAFT_SPEED_EDGES[0]],
  A: [SHAFT_SPEED_EDGES[0], SHAFT_SPEED_EDGES[1]],
  R: [SHAFT_SPEED_EDGES[1], SHAFT_SPEED_EDGES[2]],
  S: [SHAFT_SPEED_EDGES[2], SHAFT_SPEED_EDGES[3]],
  X: [SHAFT_SPEED_EDGES[3], 125],
  TX: [125, 140],
};

/** The flexes one step either side of `code`, the side nearer your speed
 *  first (top half of the band → firmer first). */
function neighbourFlexes(code: string, speedMph?: number): string[] {
  const i = FLEX_STEPS.indexOf(code);
  const softer = FLEX_STEPS[i - 1];
  const firmer = FLEX_STEPS[i + 1];
  const [lo, hi] = FLEX_BAND[code] ?? [0, 0];
  const firmerFirst = speedMph === undefined || speedMph - lo >= hi - speedMph;
  return (firmerFirst ? [firmer, softer] : [softer, firmer]).filter((c): c is string => !!c);
}

/** The flex to offer from a shaft's options: the player's flex, else one
 *  step either side (the same allowance the scoring makes), else none. */
export function flexToOffer(options: string[], flex: string, speedMph?: number): string | undefined {
  const want = flexLetter(flex);
  const withCode = (code: string) => options.find((o) => flexCodes([o]).has(code));
  return withCode(want) ?? neighbourFlexes(want, speedMph).map(withCode).find((o) => o !== undefined);
}

/** A flex name as its standard code: X-Stiff → X, Senior → A, Ladies → L. */
export function flexLetter(flex: string): string {
  if (flex === 'X-Stiff') return 'X';
  if (flex === 'Stiff') return 'S';
  if (flex === 'Regular') return 'R';
  if (flex === 'Senior') return 'A';
  return 'L';
}

// ─── Fit entry point ────────────────────────────────────────────────────────

/** The profile every shaft is scored against: attack angle through the
 *  shared resolver, then measured spin (rpm) classified against the window
 *  for that attack angle; without a measurement, the questionnaire's spin
 *  character. */
function scoringProfile(profile: ShaftFitProfile) {
  const aoa = resolveAttackAngle({
    source: 'manual',
    clubSpeedMph: profile.clubSpeedMph,
    dexterity: 'Right Handed',
    needsDrawBias: false,
    spinCategory: profile.spinCategory,
    attackAngleDeg: profile.attackAngleDeg,
    attackAngleDesc: profile.attackAngleDesc,
    handicap: profile.handicap,
  } as SwingProfile);
  const spinMeasured = typeof profile.backspinRpm === 'number' && profile.backspinRpm > 0;
  const effectiveSpin = spinMeasured
    ? classifySpin(profile.backspinRpm!, profile.clubSpeedMph, aoa.deg)
    : profile.spinCategory;
  const sp: ShaftFitProfile = { ...profile, spinCategory: effectiveSpin };
  return { sp, aoa, effectiveSpin, spinMeasured };
}

export function runShaftFit(
  profile: ShaftFitProfile,
  limit = 5,
  /** aftermarketOnly: leave out shafts sold only as stock in a head (the
   *  driver fit's upgrade list; its stock shafts are paired per head). */
  opts: { aftermarketOnly?: boolean } = {}
): ShaftFitResult {
  const { sp, aoa, effectiveSpin, spinMeasured } = scoringProfile(profile);

  // Optional current head — CONTEXT only. Tempers the shaft pick and drives
  // the loft-vs-shaft flag; it does not turn this into a system fit.
  const head = sp.currentHeadId
    ? listCurrentHeads().find((d) => d.id === sp.currentHeadId)
    : undefined;

  const families = listShaftFamilies();
  const scored: ScoredCandidate[] = [];
  for (const family of families) {
    for (const wc of family.weightClasses) {
      if (opts.aftermarketOnly && wc.listing !== 'aftermarket') continue;
      scored.push(scoreShaftCandidate(family, wc, sp, head));
    }
  }
  // Ties ordered by a neutral, profile-seeded key, never by file order.
  const tieKey = `${sp.clubSpeedMph}|${sp.tempo}|${effectiveSpin}|${sp.handicap ?? ''}|${sp.priority ?? ''}`;
  const candidates = sortByScoreNeutral(scored, (c) => `${c.family.id}:${c.weightClass.weightClass}`, tieKey);
  const places = competitionRanks(candidates.map((c) => c.score));
  const ranked: RankedShaft[] = candidates.map((c, i) => ({ ...c, place: places[i] }));

  // Brand-diverse top picks: best candidate per family first, then fill.
  const picks: RankedShaft[] = [];
  const seenFamilies = new Set<string>();
  const seenBrands = new Set<string>();
  for (const c of ranked) {
    if (picks.length >= limit) break;
    if (seenFamilies.has(c.family.id)) continue;
    if (seenBrands.has(c.family.brand) && picks.length < 3) continue; // top 3 brand-diverse
    picks.push(c);
    seenFamilies.add(c.family.id);
    seenBrands.add(c.family.brand);
  }
  for (const c of ranked) {
    if (picks.length >= limit) break;
    if (seenFamilies.has(c.family.id)) continue;
    picks.push(c);
    seenFamilies.add(c.family.id);
  }

  // Say when a pick is tied: other families that scored exactly the same.
  for (const p of picks) {
    const others = candidates
      .filter((c) => c.score === p.score && c.family.id !== p.family.id)
      .map((c) => `${c.family.brand} ${c.family.model}`);
    if (others.length) p.tiedWith = [...new Set(others)];
  }

  // Current-shaft assessment on the same rules.
  let currentAssessment: CurrentAssessment | null = null;
  if (sp.currentShaftId) {
    const fam = families.find((f) => f.id === sp.currentShaftId);
    const wc =
      fam?.weightClasses.find((w) => w.weightClass === sp.currentWeightClass) ??
      fam?.weightClasses[0];
    if (fam && wc) {
      const current = scoreShaftCandidate(fam, wc, sp, head);
      // Competition rank: a tie shares the best position ("3=" counts as 3).
      const idx = candidates.findIndex((c) => c.family.id === fam.id && c.weightClass.weightClass === wc.weightClass);
      const fieldRank = idx >= 0 ? Number.parseInt(places[idx], 10) : 0;
      currentAssessment = {
        family: fam,
        weightClass: wc,
        score: current.score,
        reasons: current.reasons,
        fieldRank: fieldRank || candidates.length,
      };
    }
  }

  // What would sharpen the fit. Measured inputs remove their ask.
  const dataAsks: string[] = [];
  if (aoa.source !== 'measured') dataAsks.push('attack-angle');
  if (!spinMeasured && effectiveSpin === 'ok') dataAsks.push('spin-rate');

  return {
    picks,
    currentAssessment,
    aoa: { degUsed: aoa.deg, source: aoa.source },
    dataAsks,
    fieldSize: candidates.length,
    riskFlags: buildRiskFlags(sp, effectiveSpin, spinMeasured),
    headContext: buildHeadContext(sp, head, effectiveSpin),
  };
}

/**
 * Head + loft CONTEXT layer. The head's character already tempered the
 * scoring (scoreShaftCandidate); here we surface the human-readable notes:
 * the adjustable-hosel "free lever" and — the key call — whether the flight problem looks like a LOFT lever (cheap sleeve
 * click) more than a shaft change, which surfaces the driver-fitter link.
 */
function buildHeadContext(
  sp: ShaftFitProfile,
  head: CurrentHead | undefined,
  effectiveSpin: 'low' | 'ok' | 'high'
): HeadContext | null {
  if (!head) return null;
  const notes: string[] = [];
  const loft = sp.currentLoftDeg;
  let loftIsLikelyLever = false;

  if (head.adjustable) {
    notes.push(
      `The ${head.model} hosel is adjustable — that loft sleeve is a free lever to try before you spend on a shaft.`
    );
  }

  // Loft-vs-shaft: when the flight problem direction is one the sleeve fixes
  // cheaply AND the head is adjustable, name loft as the first lever. Most
  // sleeves also move the face angle a little, so say to re-check start line.
  const launch = sp.launchAngleDeg;
  const flightTooHigh =
    sp.launchGoal === 'lower' || sp.spinGoal === 'lower' ||
    effectiveSpin === 'high' || (launch !== undefined && launch >= 15);
  const flightTooLow =
    sp.launchGoal === 'higher' || sp.spinGoal === 'higher' ||
    (launch !== undefined && launch <= 11);
  if (head.adjustable && loft !== undefined) {
    if (flightTooHigh && loft >= 10.5) {
      loftIsLikelyLever = true;
      notes.push(
        `You're at ${loft}° and fighting too much height/spin — clicking the sleeve down a degree is the cheapest thing to try before changing shafts. On many sleeves a loft change also moves the face a little, so re-check your start line after.`
      );
    } else if (flightTooLow && loft <= 9.5) {
      loftIsLikelyLever = true;
      notes.push(
        `You're at ${loft}° and want more height — adding loft on the sleeve is worth trying before paying for a softer-tip shaft. On many sleeves a loft change also moves the face a little, so re-check your start line after.`
      );
    }
  }

  return {
    headId: head.id,
    model: head.model,
    loftDeg: loft,
    loftIsLikelyLever,
    notes,
  };
}

/**
 * Inference layer — RISK FLAGS, not verdicts. A single set of numbers can't
 * prove a wrong shaft; the genuinely diagnostic signal is dispersion across
 * a session. So these say "suggests / may" and explain how the ranking
 * responds, leaving the confirmation to actually hitting the shaft.
 */
function buildRiskFlags(
  sp: ShaftFitProfile,
  effectiveSpin: 'low' | 'ok' | 'high',
  spinMeasured: boolean
): string[] {
  const flags: string[] = [];

  // Over-torque / too-soft signature: a two-way miss with an aggressive
  // transition is the classic "shaft can't keep the face stable" pattern.
  if (sp.shotShape === 'two-way' && sp.tempo === 'aggressive') {
    flags.push(
      'Your two-way miss with an aggressive transition is a classic over-torque / too-soft-flex signature — the picks lean toward lower-torque, more stable profiles. (The real confirmation is on the range.)'
    );
  } else if (sp.shotShape === 'two-way') {
    flags.push(
      'A two-way miss often points to a shaft that isn’t stable enough through impact — these picks lean lower-torque. Path and face control matter too, so treat this as a nudge, not a diagnosis.'
    );
  } else if (sp.shotShape === 'one-way') {
    flags.push(
      'A consistent one-way curve is mostly a path/face pattern a shaft won’t fix — so we haven’t over-weighted stability here. A draw/fade-biased HEAD is the better lever for that miss.'
    );
  }

  // Flight vs speed: high/ballooning spin suggests too active a profile.
  if (effectiveSpin === 'high') {
    flags.push(
      spinMeasured
        ? 'Your measured spin is high for your attack angle — ranked toward lower-spin shafts to bring it down.'
        : 'You described ballooning / high spin — ranked toward lower-spin shafts. A measured spin number would sharpen this.'
    );
  }
  if (effectiveSpin === 'low') {
    flags.push(
      spinMeasured
        ? 'Your measured spin is low for your attack angle — ranked toward higher-spin shafts.'
        : 'You described low spin — ranked toward higher-spin shafts. A measured spin number would sharpen this.'
    );
  }

  // Ball-flight shape: descent against its window (scored, after spin), apex
  // against its range for this club speed (shown only).
  const descent = descentNeed(sp);
  if (descent) {
    flags.push(
      descent.need === 'lower'
        ? `You land at ${descent.deg}°, steeper than the ${descent.lo}–${descent.hi}° window — ranked toward lower-flight shafts for a flatter landing and more roll.`
        : `You land at ${descent.deg}°, flatter than the ${descent.lo}–${descent.hi}° window — ranked toward higher-flight shafts for more height and carry.`
    );
  }
  if (sp.apexFt) {
    const apex = apexCheck(sp.apexFt, sp.clubSpeedMph);
    if (apex.status !== 'ok') {
      flags.push(
        `Your apex (${Math.round(sp.apexFt)} ft) is ${apex.status} for ${Math.round(sp.clubSpeedMph)} mph; the range for that speed is ${apex.lo}–${apex.hi} ft. A check only — it doesn't change the ranking.`
      );
    }
  }

  // Conditions framing.
  if (sp.conditions === 'windy') {
    flags.push('Built for windy / firm conditions — biased toward lower launch + spin and a heavier, more stable profile that holds its line in wind.');
  } else if (sp.conditions === 'soft-cold') {
    flags.push('Built for soft / cold conditions where carry is king — biased toward higher launch and a lighter, more active profile.');
  } else if (sp.conditions === 'altitude') {
    flags.push('Altitude play — nudged toward a touch more launch/spin so the ball still holds greens in thin air.');
  }

  // Priority framing.
  if (sp.priority === 'accuracy' || sp.dispersionPriority) {
    flags.push('Accuracy priority — ranked toward heavier, lower-torque, counterbalanced builds for tighter dispersion, even at a small cost to ball speed.');
  } else if (sp.priority === 'distance') {
    flags.push('Distance priority — ranked toward lighter, more active profiles for speed and launch; expect to trade a little dispersion for it.');
  }

  return flags;
}


// ─── The driver fit's shafts ────────────────────────────────────────────────

/** The driver fit's answers as shaft-tool inputs, so both pages score shafts
 *  from the same profile. Questions the driver fit doesn't ask (feel, shot
 *  shape, conditions, current shaft) are left out, the same as skipping them
 *  in the shaft tool. */
export function shaftProfileFromSwing(p: SwingProfile, tempo: ShaftFitProfile['tempo']): ShaftFitProfile {
  const launch = (p.launchChar ?? '').toLowerCase();
  const goal = (p.goal ?? '').toLowerCase();
  return {
    clubSpeedMph: p.clubSpeedMph,
    tempo,
    attackAngleDeg: p.attackAngleDeg,
    attackAngleDesc: p.attackAngleDesc,
    handicap: p.handicap,
    spinCategory: p.spinCategory,
    backspinRpm: p.backspinRpm,
    launchAngleDeg: p.launchAngleDeg,
    ballSpeedMph: p.ballSpeedMph,
    landingAngleDeg: p.landingAngleDeg,
    apexFt: p.apexHeightFt,
    ground: p.conditions === 'firm' || p.conditions === 'soft' ? p.conditions : undefined,
    launchGoal: launch.startsWith('too low') ? 'higher' : launch.startsWith('too high') ? 'lower' : 'keep',
    spinGoal: 'keep',
    priority: goal.includes('accuracy first') ? 'accuracy' : goal.includes('maximum distance') ? 'distance' : 'balanced',
  };
}

/** A head's stock shafts, best first: each scored as the head's maker lists
 *  it, with the same rules as every other shaft. Positive scores only, one
 *  weight per shaft line; paid (upcharge) upgrades are not stock. */
export function stockShaftOptions(
  headId: string,
  stockShafts: StockShaftEntry[],
  profile: ShaftFitProfile,
  limit = 3
): StockShaftOption[] {
  const { sp } = scoringProfile(profile);
  const flex = getEffectiveFlex(sp.clubSpeedMph, sp.tempo);
  const scored: StockShaftOption[] = [];
  for (const shaft of stockShafts) {
    if (!shaft.compatibleHeads.includes(headId) || shaft.stockTier === 'upcharge') continue;
    const listing = stockListing(shaft.id);
    if (!listing) continue;
    const c = scoreShaftCandidate(listing.family, listing.weightClass, sp);
    scored.push({ shaft, flex: flexToOffer(shaft.flexOptions, flex, sp.clubSpeedMph) ?? shaft.flexOptions[0], score: c.score });
  }
  const ranked = sortByScoreNeutral(
    scored.filter((x) => x.score > 0),
    (x) => x.shaft.id,
    `${headId}|${Math.round(sp.clubSpeedMph)}|${sp.tempo}|${sp.spinCategory}`
  );
  const lines = new Set<string>();
  return ranked
    .filter((x) => {
      const line = x.shaft.line ?? x.shaft.id;
      if (lines.has(line)) return false;
      lines.add(line);
      return true;
    })
    .slice(0, limit);
}

// ─── Comparator ─────────────────────────────────────────────────────────────

export interface ShaftComparison {
  a: { family: ShaftFamily; weightClass: ShaftWeightClass };
  b: { family: ShaftFamily; weightClass: ShaftWeightClass };
  deltas: {
    weightG: number;
    torqueDeg?: number;
    tipTierDelta?: number;
  };
  /** What the specs suggest for switching FROM a TO b, in the fit engine's
   *  terms. Tendencies, not measurements: a fitting settles it. */
  predictions: string[];
}

export function compareShafts(
  aFamilyId: string,
  aClass: string,
  bFamilyId: string,
  bClass: string
): ShaftComparison | null {
  const families = listShaftFamilies();
  const fa = families.find((f) => f.id === aFamilyId);
  const fb = families.find((f) => f.id === bFamilyId);
  const wa = fa?.weightClasses.find((w) => w.weightClass === aClass);
  const wb = fb?.weightClasses.find((w) => w.weightClass === bClass);
  if (!fa || !fb || !wa || !wb) return null;

  const predictions: string[] = [];
  const dW = wb.weightG - wa.weightG;
  if (Math.abs(dW) >= 5) {
    predictions.push(
      dW > 0
        ? `${dW} g heavier. Heavier shafts tend to feel steadier and can cost some club speed; how much varies by golfer`
        : `${Math.abs(dW)} g lighter. Lighter shafts tend to be easier to swing fast, and easier to get quick with`
    );
  }

  let dT: number | undefined;
  if (wa.torque !== undefined && wb.torque !== undefined) {
    dT = Math.round((wb.torque - wa.torque) * 10) / 10;
    if (Math.abs(dT) >= 0.5) {
      predictions.push(
        (dT < 0
          ? `${Math.abs(dT)}° less torque. The shaft twists less, which usually feels firmer`
          : `${dT}° more torque. The shaft twists more, which usually feels livelier`) +
          (fa.brand !== fb.brand ? ' (makers measure torque differently, so a small gap across brands means little)' : '')
      );
    }
  }

  const tipA = tipTier(wa);
  const tipB = tipTier(wb);
  let dTip: number | undefined;
  if (tipA !== undefined && tipB !== undefined) {
    dTip = tipB - tipA;
    if (dTip > 0) predictions.push('Firmer tip section. Firmer tips tend toward lower launch and less spin');
    else if (dTip < 0) predictions.push('Softer tip section. Softer tips tend toward higher launch and more spin');
  }
  const rated = (w: ShaftWeightClass) => [w.launchChar && `${w.launchChar} launch`, w.spinChar && `${w.spinChar} spin`].filter(Boolean).join(', ');
  if (rated(wa) && rated(wb) && rated(wa) !== rated(wb)) {
    predictions.push(`Their makers rate them ${rated(wa)} and ${rated(wb)}`);
  }

  if (predictions.length === 0) {
    predictions.push('These read as very similar on paper; feel and price can decide.');
  }

  return {
    a: { family: fa, weightClass: wa },
    b: { family: fb, weightClass: wb },
    deltas: { weightG: dW, torqueDeg: dT, tipTierDelta: dTip },
    predictions,
  };
}
