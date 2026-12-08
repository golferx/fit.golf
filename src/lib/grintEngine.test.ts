/**
 * Engine-level smoke test for Grint signal integration. Verifies:
 *
 *   1. Without grintSignals, scoreHeads behaves exactly as before
 *      (regression guard — confirms the new arg is truly optional)
 *   2. forgivenessHint='high' tilts scores toward forgiving heads
 *      and away from tour-workable / low-spin-control
 *   3. consistency='erratic' penalises low-forgiveness heads
 *   4. The total Grint nudge stays bounded (~±15) so it doesn't
 *      override the LM-driven primary signals
 *
 *   npx tsx src/lib/grintEngine.test.ts
 */

import { runEngine } from './driverFit';
import { getDescentTargets, scoreHeads, selectConsistentHeads, calculateOptimalLoft, getLaunchTargets, GRINT_CAP, getEffectiveFlex, estimateSpeedFromDistance, resolveAttackAngle, assumedAttackAngle, loftSurface, missingDataAsks } from './fittingEngine';
import shaftsJson from './shafts.json';
import {
  parseCohortHash,
  computeCrowdPrior,
  summarizeCohort,
  CROWD_PRIOR_BOUND,
  type CohortStats,
} from './crowd';
import headsDb from './heads.json';
import headsDbFull from './heads.json';
import shaftsDbFull from './shafts.json';
import stockShaftsDbFull from './stockShafts.json';
import golfBallsDbFull from './golfBalls.json';
import type { SwingProfile, HeadEntry, GrintSignals } from './types';

let failed = 0;
let passed = 0;

function assert(cond: unknown, label: string, detail?: unknown) {
  if (cond) {
    passed++;
    return;
  }
  failed++;
  console.error(`  ✗ ${label}`);
  if (detail !== undefined) console.error('    ', detail);
}

const heads = headsDb.heads as HeadEntry[];

// A neutral mid-handicap profile — no draw/fade bias, ok spin
const baseProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 95,
  dexterity: 'Right Handed',
  handicap: 'mid_8to14',
  needsDrawBias: false,
  spinCategory: 'ok',
};

const allFamilies = [
  'versatile-distance',
  'max-forgiveness',
  'draw-bias',
  'low-spin-control',
  'tour-workable',
  'lightweight-speed',
];

// ─── 1. Regression: omitting grintSignals matches old behaviour ───────────
console.log('\n[regression: scoreHeads without grintSignals]');
const baseScores = new Map(
  scoreHeads(heads, baseProfile, allFamilies).map((s) => [s.head.id, s.score])
);
const baseScoresAgain = new Map(
  scoreHeads(heads, baseProfile, allFamilies, undefined).map((s) => [s.head.id, s.score])
);
assert(
  Array.from(baseScores.entries()).every(([id, s]) => baseScoresAgain.get(id) === s),
  'undefined grintSignals produces identical scores to omitted arg'
);

// ─── The Grint's total is capped at GRINT_CAP, every signal at once ────────
console.log('\n[Grint contribution capped at GRINT_CAP]');
{
  const all: GrintSignals = {
    source: 'thegrint', forgivenessHint: 'high', consistency: 'erratic', trend: 'unknown', drivingDifficulty: 'tee-game-weakness',
  };
  const base = new Map(scoreHeads(heads, baseProfile, allFamilies).map((s) => [s.head.id, s.score]));
  const worst = Math.max(...scoreHeads(heads, baseProfile, allFamilies, all).map((s) => Math.abs(s.score - (base.get(s.head.id) ?? 0))));
  assert(worst <= GRINT_CAP, `every head moves at most ${GRINT_CAP} points (got ${worst})`);
}

// ─── 2. forgivenessHint='high' tilts scores correctly ─────────────────────
console.log('\n[forgivenessHint=high tilts scoring]');
const highSignals: GrintSignals = {
  source: 'thegrint',
  forgivenessHint: 'high',
  consistency: 'unknown',
  trend: 'unknown',
};
const highScores = new Map(
  scoreHeads(heads, baseProfile, allFamilies, highSignals).map((s) => [s.head.id, s.score])
);

let forgivingBoosted = 0;
let tourPenalised = 0;
for (const h of heads) {
  const delta = (highScores.get(h.id) ?? 0) - (baseScores.get(h.id) ?? 0);
  if (h.forgivenessTier >= 4 && delta > 0) forgivingBoosted++;
  if (h.family === 'tour-workable' && delta < 0) tourPenalised++;
  if (h.family === 'low-spin-control' && delta < 0) tourPenalised++;
  // Sanity: per-head Grint delta must stay bounded
  assert(
    Math.abs(delta) <= 16,
    `head "${h.id}" Grint delta within ±16 (got ${delta})`,
    { family: h.family, forgivenessTier: h.forgivenessTier, delta }
  );
}
assert(forgivingBoosted >= 5, `≥5 forgiving heads boosted (got ${forgivingBoosted})`);
assert(
  tourPenalised >= 2,
  `tour-workable / low-spin-control heads penalised (got ${tourPenalised})`
);

// ─── 3. consistency='erratic' penalises low-forgiveness heads ─────────────
console.log('\n[consistency=erratic penalises low-tier heads]');
const erraticSignals: GrintSignals = {
  source: 'thegrint',
  forgivenessHint: 'neutral', // isolate consistency effect
  consistency: 'erratic',
  trend: 'unknown',
};
const erraticScores = new Map(
  scoreHeads(heads, baseProfile, allFamilies, erraticSignals).map((s) => [s.head.id, s.score])
);
let lowTierPenalised = 0;
for (const h of heads) {
  const delta = (erraticScores.get(h.id) ?? 0) - (baseScores.get(h.id) ?? 0);
  if (h.forgivenessTier <= 2 && delta < 0) lowTierPenalised++;
}
assert(lowTierPenalised >= 1, `at least 1 low-tier head penalised by erratic flag (got ${lowTierPenalised})`);

// ─── 4. Grint signals don't flip top pick from a confident LM scenario ────
// A high-handicap slicer profile must still get a draw-bias / max-forgiveness
// head as #1 regardless of any Grint signal — Grint shouldn't override LM data.
console.log('\n[Grint signals do not override LM-driven primary picks]');
const slicerProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 88,
  dexterity: 'Right Handed',
  handicap: 'highMid_15to20',
  needsDrawBias: true,
  spinCategory: 'high',
};

for (const signals of [
  undefined,
  { source: 'thegrint' as const, forgivenessHint: 'neutral' as const, consistency: 'consistent' as const, trend: 'stable' as const },
  { source: 'thegrint' as const, forgivenessHint: 'high' as const, consistency: 'erratic' as const, trend: 'declining' as const },
]) {
  const ranked = scoreHeads(heads, slicerProfile, allFamilies, signals)
    .sort((a, b) => b.score - a.score);
  const topFamily = ranked[0].head.family;
  assert(
    ['draw-bias', 'max-forgiveness'].includes(topFamily),
    `slicer top pick stays in {draw-bias, max-forgiveness} regardless of grintSignals (got ${topFamily}, signals=${JSON.stringify(signals)})`
  );
}

// ─── 5. Max-forgiveness gating by handicap ────────────────────────────────
// Verifies the symmetric handicap penalty added 2026-05-13 — tour-level
// (scratch_plus) and low-handicap players should not receive
// max-forgiveness heads as their primary pick, even with a tempo/spin
// profile that would otherwise route them there. Mirror of the existing
// low-spin-control penalty.
//
// Each fixture constructs allFamilies the same way runEngine does:
// union of (matrixLookup[tempo_spin]) ∪ (handicapFamilyGuide[hcp]). The
// previous version of this test put max-forgiveness at rank 0 of an
// arbitrary array, which doesn't reflect real engine behavior.
console.log('\n[max-forgiveness gated for tour / low handicaps]');

const matrix = (headsDbFull as unknown as { matrixLookup: Record<string, string[]> }).matrixLookup;
const hcpGuide = (headsDbFull as unknown as { handicapFamilyGuide: Record<string, string[]> })
  .handicapFamilyGuide;

function buildAllFamilies(matrixKey: string, hcp: string): string[] {
  const headFamilies = matrix[matrixKey] ?? matrix['moderate_ok'];
  const hcpFamilies = hcpGuide[hcp] ?? hcpGuide['mid_8to14'];
  return [...new Set([...headFamilies, ...hcpFamilies])];
}

// Fast scratch player, moderate tempo, ok spin — most common tour profile
const scratchProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 110,
  dexterity: 'Right Handed',
  handicap: 'scratch_plus',
  needsDrawBias: false,
  spinCategory: 'ok',
};
const scratchFamilies = buildAllFamilies('moderate_ok', 'scratch_plus');
const scratchRanked = scoreHeads(heads, scratchProfile, scratchFamilies)
  .sort((a, b) => b.score - a.score);
assert(
  scratchRanked[0].head.family !== 'max-forgiveness',
  `scratch_plus top pick should not be max-forgiveness (got ${scratchRanked[0].head.family} — ${scratchRanked[0].head.id})`
);
assert(
  ['low-spin-control', 'tour-workable', 'versatile-distance'].includes(scratchRanked[0].head.family),
  `scratch_plus top pick should be in {low-spin-control, tour-workable, versatile-distance} (got ${scratchRanked[0].head.family})`
);

// Low-handicap player at 100 mph — moderate_ok matrix doesn't gate
// max-forgiveness via the handicap guide alone (matrix path still includes
// it), so the new penalty has to pull it below versatile-distance / LSC
const lowHcpProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 100,
  dexterity: 'Right Handed',
  handicap: 'low_1to7',
  needsDrawBias: false,
  spinCategory: 'ok',
};
const lowFamilies = buildAllFamilies('moderate_ok', 'low_1to7');
const lowHcpRanked = scoreHeads(heads, lowHcpProfile, lowFamilies)
  .sort((a, b) => b.score - a.score);
assert(
  lowHcpRanked[0].head.family !== 'max-forgiveness',
  `low_1to7 top pick should not be max-forgiveness (got ${lowHcpRanked[0].head.family} — ${lowHcpRanked[0].head.id})`
);

// High-handicap player at 85 mph, smooth tempo, high spin — the segment
// max-forgiveness is BUILT FOR. Must still be a viable top pick.
const highHcpProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 85,
  dexterity: 'Right Handed',
  handicap: 'high_21plus',
  needsDrawBias: false,
  spinCategory: 'high',
};
const highFamilies = buildAllFamilies('smooth_high', 'high_21plus');
const highHcpRanked = scoreHeads(heads, highHcpProfile, highFamilies)
  .sort((a, b) => b.score - a.score);
assert(
  ['max-forgiveness', 'draw-bias', 'lightweight-speed', 'versatile-distance'].includes(
    highHcpRanked[0].head.family
  ),
  `high_21plus top pick should still be in {max-forgiveness, draw-bias, lightweight-speed, versatile-distance} (got ${highHcpRanked[0].head.family})`
);

// Slow swing mid-handicapper — the *intended* max-forgiveness target.
// This is the wording from the product requirement: "limited to slower
// swing speeds or mid handicappers." Make sure max-forgiveness can
// still win for this profile (mid + slow speed + smooth tempo).
const slowMidProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 88,
  dexterity: 'Right Handed',
  handicap: 'mid_8to14',
  needsDrawBias: false,
  spinCategory: 'ok',
};
const slowMidFamilies = buildAllFamilies('smooth_ok', 'mid_8to14');
const slowMidRanked = scoreHeads(heads, slowMidProfile, slowMidFamilies)
  .sort((a, b) => b.score - a.score);
const slowMidTop3Families = slowMidRanked.slice(0, 3).map((s) => s.head.family);
assert(
  slowMidTop3Families.includes('max-forgiveness') ||
    slowMidTop3Families.includes('versatile-distance'),
  `slow mid handicap top 3 should include max-forgiveness or versatile-distance (got ${slowMidTop3Families.join(', ')})`
);

// ─── 5b. drivingDifficulty nudge ──────────────────────────────────────────
console.log('\n[drivingDifficulty=tee-game-weakness nudges forgiveness]');
const teeWeakSignals: GrintSignals = {
  source: 'thegrint',
  forgivenessHint: 'neutral',
  consistency: 'unknown',
  trend: 'unknown',
  drivingDifficulty: 'tee-game-weakness',
};
const teeWeakScores = new Map(
  scoreHeads(heads, baseProfile, allFamilies, teeWeakSignals).map((s) => [s.head.id, s.score])
);
let teeForgivingBoosted = 0;
let teeWorkablePenalised = 0;
for (const h of heads) {
  const delta = (teeWeakScores.get(h.id) ?? 0) - (baseScores.get(h.id) ?? 0);
  if (h.forgivenessTier >= 4 && delta > 0) teeForgivingBoosted++;
  if ((h.family === 'tour-workable' || h.family === 'low-spin-control') && delta < 0)
    teeWorkablePenalised++;
  assert(Math.abs(delta) <= 16, `tee-weakness delta bounded for ${h.id} (got ${delta})`);
}
assert(teeForgivingBoosted >= 3, `tee-game-weakness boosts forgiving heads (got ${teeForgivingBoosted})`);
assert(teeWorkablePenalised >= 2, `tee-game-weakness penalises workable heads (got ${teeWorkablePenalised})`);

// ─── 6. Brand-preference routing (selectConsistentHeads) ──────────────────
// Verifies that when a user picks a brand preference, the engine slots
// the highest-scoring head from that brand at position #1 and leaves
// positions #2 / #3 brand-agnostic.
console.log('\n[brand preference routes top pick]');

function rankedByBrand(profile: SwingProfile, brandPref: string): string[] {
  const result = runEngine(
    { ...profile, brandPreference: brandPref },
    headsDbFull as unknown as Parameters<typeof runEngine>[1],
    shaftsDbFull as unknown as Parameters<typeof runEngine>[2],
    stockShaftsDbFull as Parameters<typeof runEngine>[3],
    golfBallsDbFull as Parameters<typeof runEngine>[4]
  );
  return result.topHeads.map((h) => h.brand);
}

const midProfile: SwingProfile = {
  source: 'manual',
  clubSpeedMph: 95,
  dexterity: 'Right Handed',
  handicap: 'mid_8to14',
  needsDrawBias: false,
  spinCategory: 'ok',
};

// Pick each of the 5 brands as preference; verify #1 is that brand
for (const brand of ['TaylorMade', 'Callaway', 'Ping', 'Cobra', 'Titleist']) {
  const brands = rankedByBrand(midProfile, brand);
  assert(
    brands[0] === brand,
    `${brand} preference → top pick brand should be ${brand} (got ${brands[0]}, full list: ${brands.join(', ')})`
  );
}

// no_preference should NOT lock the top brand to anything specific
const neutralBrands = rankedByBrand(midProfile, 'no_preference');
assert(neutralBrands.length === 3, `no_preference returns 3 picks (got ${neutralBrands.length})`);

// "other" should behave like no_preference (skipped branch)
const otherBrands = rankedByBrand(midProfile, 'other');
assert(otherBrands.length === 3, `'other' returns 3 picks (got ${otherBrands.length})`);

// Direct selectConsistentHeads call with brand pref + slicer needsDraw=true.
// Brand preference should win over slicer-specific selection.
const slicerScored = scoreHeads(heads, slicerProfile, scratchFamilies).sort(
  (a, b) => b.score - a.score
);
const slicerTitleist = selectConsistentHeads(slicerScored, true, 'Titleist');
assert(
  slicerTitleist[0]?.brand === 'Titleist',
  `slicer + Titleist preference → #1 is Titleist (got ${slicerTitleist[0]?.brand})`
);

// ─── Loft responds to ball-flight / launch (high ball flight → less loft) ──
console.log('\n[loft drops for high ball flight]');
{
  // Baseline 84-96 band, neutral attack, neutral spin → continuous-surface
  // anchor 11.0 (was matrix 10.5; the surface raised the 90mph/neutral
  // anchor toward launch-optimal).
  const base = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300 });
  assert(base === 11, `baseline 84to96 neutral loft = 11.0 (got ${base})`);

  // Same player but says ball flight is "Too high" → loft should drop
  const tooHigh = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchChar: 'Too high' });
  assert(tooHigh < base, `launchChar 'Too high' lowers loft (got ${tooHigh} vs ${base})`);
  assert(tooHigh >= 8, `loft stays clamped ≥ 8 (got ${tooHigh})`);

  // "balloon" wording also drops loft
  const balloon = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchChar: 'My drives balloon up' });
  assert(balloon < base, `'balloon' wording lowers loft (got ${balloon})`);

  // Measured launch well above the band window → drop loft (and more so when far out)
  const target = getLaunchTargets(90, 0); // 90 mph, level attack angle
  const highMeasured = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchDeg: target.hi + 4 });
  assert(highMeasured <= base - 1, `measured high launch lowers loft ≥1° (got ${highMeasured})`);

  // "Too low" should raise loft
  const tooLow = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchChar: 'Too low' });
  assert(tooLow > base, `launchChar 'Too low' raises loft (got ${tooLow} vs ${base})`);
  assert(tooLow <= 14, `loft stays clamped ≤ 14 (got ${tooLow})`);

  // No launch info → unchanged (regression)
  const noInfo = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300 });
  assert(noInfo === base, `no launch info leaves loft unchanged (got ${noInfo})`);

  // Guarantee the EXACT guided-flow (ManualIntake) pill strings trigger
  // the correction. If these labels are ever edited, this test fails loudly
  // rather than silently disabling the loft fix for guided-flow players.
  const guidedTooHigh = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchChar: 'Too high — balloons' });
  assert(guidedTooHigh < base, `guided 'Too high — balloons' lowers loft (got ${guidedTooHigh})`);
  const guidedTooLow = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchChar: "Too low — ball doesn't get up" });
  assert(guidedTooLow > base, `guided 'Too low …' raises loft (got ${guidedTooLow})`);
  // "About right" / "Not sure" must NOT move loft
  const guidedNeutral = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300, launchChar: 'About right' });
  assert(guidedNeutral === base, `guided 'About right' leaves loft unchanged (got ${guidedNeutral})`);
}

// ─── Tempo-adjusted flex on band edges (getEffectiveFlex) ──────────────────
console.log('\n[tempo nudges flex on band edges]');
{
  // Mid-band players: tempo never changes flex
  assert(getEffectiveFlex(90, 'aggressive') === 'Regular', `90mph aggressive stays Regular (got ${getEffectiveFlex(90, 'aggressive')})`);
  assert(getEffectiveFlex(90, 'smooth') === 'Regular', `90mph smooth stays Regular (got ${getEffectiveFlex(90, 'smooth')})`);
  assert(getEffectiveFlex(100, 'moderate') === 'Stiff', `100mph moderate stays Stiff (got ${getEffectiveFlex(100, 'moderate')})`);

  // Top edge of Regular (85-94) + aggressive → Stiff
  assert(getEffectiveFlex(93, 'aggressive') === 'Stiff', `93mph aggressive → Stiff (got ${getEffectiveFlex(93, 'aggressive')})`);
  assert(getEffectiveFlex(94, 'aggressive') === 'Stiff', `94mph aggressive → Stiff (got ${getEffectiveFlex(94, 'aggressive')})`);
  // Just outside the 3mph edge — no change
  assert(getEffectiveFlex(91, 'aggressive') === 'Regular', `91mph aggressive stays Regular (got ${getEffectiveFlex(91, 'aggressive')})`);
  // Aggressive but moderate tempo would not change it (control)
  assert(getEffectiveFlex(94, 'moderate') === 'Regular', `94mph moderate stays Regular (got ${getEffectiveFlex(94, 'moderate')})`);

  // Top edge of Stiff (95-104) + aggressive → X-Stiff (102-104)
  assert(getEffectiveFlex(103, 'aggressive') === 'X-Stiff', `103mph aggressive → X-Stiff (got ${getEffectiveFlex(103, 'aggressive')})`);

  // Bottom edge of own band + smooth → drop a flex
  assert(getEffectiveFlex(96, 'smooth') === 'Regular', `96mph smooth → Regular (got ${getEffectiveFlex(96, 'smooth')})`);
  assert(getEffectiveFlex(85, 'smooth') === 'Senior', `85mph smooth → Senior (got ${getEffectiveFlex(85, 'smooth')})`);
  // Comfortably above floor — no softening
  assert(getEffectiveFlex(101, 'smooth') === 'Stiff', `101mph smooth stays Stiff (got ${getEffectiveFlex(101, 'smooth')})`);

  // X-Stiff can't go higher; Ladies can't go lower (clamps)
  assert(getEffectiveFlex(120, 'aggressive') === 'X-Stiff', `120mph aggressive clamps X-Stiff (got ${getEffectiveFlex(120, 'aggressive')})`);
  assert(getEffectiveFlex(60, 'smooth') === 'Ladies', `60mph smooth clamps Ladies (got ${getEffectiveFlex(60, 'smooth')})`);
}

// ─── Crowd prior + cohort proof ──────────────────────────────────
console.log('\n[crowd: parseCohortHash]');
{
  const hash = {
    'callaway-quantum-max-d:shown': 20,
    'callaway-quantum-max-d:hy': '12',
    'callaway-quantum-max-d:hn': 2,
    'callaway-quantum-max-d:buy': 4,
    'ping-g440-max:shown': 15,
  };
  const stats = parseCohortHash(hash);
  assert(stats.fittings === 35, `fittings = 35 (got ${stats.fittings})`);
  const a = stats.heads.find((h) => h.headId === 'callaway-quantum-max-d');
  // Head ids contain hyphens but no colons — must parse intact.
  assert(!!a, 'hyphenated head id parsed intact');
  assert(a?.helpfulYes === 12 && a?.purchased === 4, `head A counts (got hy=${a?.helpfulYes} buy=${a?.purchased})`);
}

console.log('\n[crowd: prior is a no-op until the cohort is established]');
{
  const cold: CohortStats = {
    fittings: 10, // < PRIOR_MIN_FITTINGS (25)
    outcomeCount: 4,
    heads: [
      { headId: 'a', shown: 6, helpfulYes: 3, helpfulNo: 0, purchased: 1 },
      { headId: 'b', shown: 4, helpfulYes: 0, helpfulNo: 0, purchased: 0 },
    ],
  };
  assert(Object.keys(computeCrowdPrior(cold)).length === 0, 'cold cohort → empty prior');
  assert(Object.keys(computeCrowdPrior(null)).length === 0, 'null stats → empty prior');
}

console.log('\n[crowd: established cohort nudges toward better outcomes, bounded]');
{
  const stats: CohortStats = {
    fittings: 35,
    outcomeCount: 28,
    heads: [
      { headId: 'good', shown: 20, helpfulYes: 12, helpfulNo: 2, purchased: 4 },
      { headId: 'bad', shown: 15, helpfulYes: 2, helpfulNo: 8, purchased: 0 },
    ],
  };
  const prior = computeCrowdPrior(stats);
  assert((prior['good'] ?? 0) > 0, `better-outcome head nudged up (got ${prior['good']})`);
  assert((prior['bad'] ?? 0) < 0, `worse-outcome head nudged down (got ${prior['bad']})`);
  const within = Object.values(prior).every((n) => Math.abs(n) <= CROWD_PRIOR_BOUND + 1e-9);
  assert(within, `all nudges within ±${CROWD_PRIOR_BOUND} (got ${JSON.stringify(prior)})`);
  // A head below the per-head impression floor earns no nudge.
  const sparse: CohortStats = {
    fittings: 35,
    outcomeCount: 28,
    heads: [
      { headId: 'good', shown: 30, helpfulYes: 18, helpfulNo: 2, purchased: 6 },
      { headId: 'tiny', shown: 5 - 1, helpfulYes: 0, helpfulNo: 0, purchased: 0 }, // below PRIOR_MIN_HEAD_SHOWN
    ],
  };
  assert(computeCrowdPrior(sparse)['tiny'] === undefined, 'head below impression floor gets no nudge');
}

console.log('\n[crowd: affiliate purchases never move the prior]');
{
  const base: CohortStats = {
    fittings: 35,
    outcomeCount: 24,
    heads: [
      { headId: 'a', shown: 20, helpfulYes: 10, helpfulNo: 4, purchased: 0 },
      { headId: 'b', shown: 15, helpfulYes: 6, helpfulNo: 4, purchased: 0 },
    ],
  };
  const withPurchases: CohortStats = {
    ...base,
    outcomeCount: base.outcomeCount + 12,
    heads: base.heads.map((h) => (h.headId === 'b' ? { ...h, purchased: 12 } : h)),
  };
  assert(
    JSON.stringify(computeCrowdPrior(base)) === JSON.stringify(computeCrowdPrior(withPurchases)),
    `purchases leave the prior unchanged (got ${JSON.stringify(computeCrowdPrior(base))} vs ${JSON.stringify(computeCrowdPrior(withPurchases))})`
  );
  // Purchases alone can't clear the activation gate: 4 ratings + 20 purchases.
  const purchaseHeavy: CohortStats = {
    fittings: 35,
    outcomeCount: 24,
    heads: [
      { headId: 'a', shown: 20, helpfulYes: 2, helpfulNo: 0, purchased: 15 },
      { headId: 'b', shown: 15, helpfulYes: 0, helpfulNo: 2, purchased: 5 },
    ],
  };
  assert(Object.keys(computeCrowdPrior(purchaseHeavy)).length === 0, 'purchases do not count toward the activation gate');
}

console.log('\n[crowd: cohort proof gating]');
{
  const tiny: CohortStats = { fittings: 3, outcomeCount: 0, heads: [{ headId: 'a', shown: 3, helpfulYes: 0, helpfulNo: 0, purchased: 0 }] };
  assert(summarizeCohort(tiny) === null, 'below 5 fittings → no proof');

  const belonging: CohortStats = { fittings: 6, outcomeCount: 1, heads: [{ headId: 'a', shown: 6, helpfulYes: 1, helpfulNo: 0, purchased: 0 }] };
  const bp = summarizeCohort(belonging);
  assert(bp?.fittings === 6 && !bp?.topHeadId, 'belonging proof has count but no top head (too few outcomes)');

  const popular: CohortStats = {
    fittings: 12,
    outcomeCount: 12,
    heads: [
      { headId: 'a', shown: 7, helpfulYes: 5, helpfulNo: 0, purchased: 2 }, // signal 7
      { headId: 'b', shown: 5, helpfulYes: 3, helpfulNo: 1, purchased: 0 }, // signal 3
    ],
  };
  const pp = summarizeCohort(popular);
  assert(pp?.topHeadId === 'a', `most-popular head surfaces with enough outcomes (got ${pp?.topHeadId})`);
}

// ─── Shot-shape: handedness is NOT mirrored; desired-shape gates correction ─
console.log('\n[shot shape: LH hook → fade-bias head, same as RH]');
{
  // Build a draw-bias head and a fade-friendly (adjustable, no built-in draw)
  // head from the real DB so we compare engine output, not fixtures.
  const drawHead = heads.find((h) => h.drawBiasBuiltIn);
  const fadeHead = heads.find((h) => !h.drawBiasBuiltIn && h.drawBiasAvailable);
  assert(!!drawHead && !!fadeHead, 'found a draw-bias head and an adjustable non-draw head in DB');

  const mk = (over: Partial<SwingProfile>): SwingProfile => ({
    source: 'manual',
    clubSpeedMph: 95,
    dexterity: 'Right Handed',
    handicap: 'mid_8to14',
    needsDrawBias: false,
    spinCategory: 'ok',
    ...over,
  });

  // A hook → fade bias, for BOTH hands (no mirroring). With needsFadeBias the
  // draw-bias head is penalised hard; the adjustable head is favoured.
  const scoreHook = (dex: 'Right Handed' | 'Left Handed') => {
    const scored = scoreHeads(heads, mk({ dexterity: dex, needsFadeBias: true }), allFamilies);
    const d = scored.find((s) => s.head.id === drawHead!.id)!.score;
    const f = scored.find((s) => s.head.id === fadeHead!.id)!.score;
    return { d, f };
  };
  const rh = scoreHook('Right Handed');
  const lh = scoreHook('Left Handed');
  assert(rh.f > rh.d, `RH hook: adjustable head beats draw-bias head (${rh.f} > ${rh.d})`);
  assert(lh.f > lh.d, `LH hook: adjustable head beats draw-bias head (${lh.f} > ${lh.d})`);
  assert(rh.d === lh.d && rh.f === lh.f, 'LH and RH hook score identically (no mirroring)');
}

console.log('\n[shot shape: controlled fade kept → no draw bias, favours forgiveness]');
{
  const drawHead = heads.find((h) => h.drawBiasBuiltIn)!;
  const forgivingAdj = heads.find(
    (h) => !h.drawBiasBuiltIn && h.drawBiasAvailable && h.forgivenessTier >= 4
  );
  const base: SwingProfile = {
    source: 'manual',
    clubSpeedMph: 95,
    dexterity: 'Right Handed',
    handicap: 'mid_8to14',
    needsDrawBias: false,
    spinCategory: 'ok',
  };
  // "keep" must NOT push a built-in draw head (no needsDraw set).
  const keep = scoreHeads(heads, { ...base, desiredShape: 'keep' }, allFamilies);
  const straighten = scoreHeads(
    heads,
    { ...base, desiredShape: 'straighten', needsDrawBias: true },
    allFamilies
  );
  const drawKeep = keep.find((s) => s.head.id === drawHead.id)!.score;
  const drawStraighten = straighten.find((s) => s.head.id === drawHead.id)!.score;
  assert(
    drawStraighten > drawKeep,
    `slicer who wants to straighten scores the draw head far higher than a keep-shape fader (${drawStraighten} > ${drawKeep})`
  );
  if (forgivingAdj) {
    const adjKeep = keep.find((s) => s.head.id === forgivingAdj.id)!.score;
    const adjNeutral = scoreHeads(heads, base, allFamilies).find((s) => s.head.id === forgivingAdj.id)!.score;
    assert(adjKeep > adjNeutral, `keep-shape boosts the forgiving adjustable head (${adjKeep} > ${adjNeutral})`);
  }
}

// ─── Swing-speed estimate from driver distance ─────────────────────────────
console.log('\n[estimateSpeedFromDistance]');
{
  assert(estimateSpeedFromDistance(0) === 0, 'no distance → 0');
  // About 2.45 yd of total distance per mph of club speed.
  assert(estimateSpeedFromDistance(208) === 85, `208 yd → ~85 mph (got ${estimateSpeedFromDistance(208)})`);
  assert(estimateSpeedFromDistance(245) === 100, `245 yd → ~100 mph (got ${estimateSpeedFromDistance(245)})`);
  // Clamped to the supported band
  assert(estimateSpeedFromDistance(100) === 55, `very short clamps to 55 (got ${estimateSpeedFromDistance(100)})`);
  assert(estimateSpeedFromDistance(400) === 130, `very long clamps to 130 (got ${estimateSpeedFromDistance(400)})`);
}

// ─── Brand diversity across the 3 head spots ───────────────────────────────
console.log('\n[brand diversity across the 3 head spots]');
{
  // Two Callaway heads scored highest. Without diversity the top 3 by score
  // could be 2 Callaways; selection should keep the top Callaway at #1 then
  // fill #2/#3 with different brands.
  const scored = heads
    .map((h) => ({ head: h, score: h.brand === 'Callaway' ? 100 : 60 }))
    .sort((a, b) => b.score - a.score);
  const picks = selectConsistentHeads(scored, false);
  assert(picks.length === 3, `returns 3 heads (got ${picks.length})`);
  assert(picks[0].brand === 'Callaway', `#1 is the top-scored brand (got ${picks[0].brand})`);
  const brands = new Set(picks.map((h) => h.brand));
  assert(brands.size === 3, `all 3 spots are different brands (got ${picks.map((h) => h.brand).join(', ')})`);

  // Brand preference: #1 honours the preference, #2/#3 still diversify.
  const prefPicks = selectConsistentHeads(scored, false, 'Callaway');
  assert(prefPicks[0].brand === 'Callaway', 'brand-pref #1 is the preferred brand');
  assert(
    new Set(prefPicks.map((h) => h.brand)).size === 3,
    `brand-pref still diversifies #2/#3 (got ${prefPicks.map((h) => h.brand).join(', ')})`
  );

  // Full-engine smoke: a mid-handicap RH profile should not return a
  // same-brand pair across the 3 heads.
  const rec = runEngine(
    { source: 'manual', clubSpeedMph: 95, dexterity: 'Right Handed', handicap: 'mid_8to14', needsDrawBias: false, spinCategory: 'ok' },
    headsDbFull as unknown as Parameters<typeof runEngine>[1],
    shaftsDbFull as unknown as Parameters<typeof runEngine>[2],
    stockShaftsDbFull as Parameters<typeof runEngine>[3],
    golfBallsDbFull as Parameters<typeof runEngine>[4]
  );
  const recBrands = rec.topHeads.map((h) => h.brand);
  assert(
    new Set(recBrands).size === recBrands.length,
    `runEngine returns distinct brands across head spots (got ${recBrands.join(', ')})`
  );
}

// ─── AoA resolution: measured / described / assumed ─────────────────────────
console.log('\n[AoA resolver: source priority + population prior]');
{
  const base = {
    source: 'manual' as const,
    clubSpeedMph: 92,
    dexterity: 'Right Handed' as const,
    needsDrawBias: false,
    spinCategory: 'ok' as const,
  };
  // Descriptor beats numeric (the numeric was derived FROM the descriptor).
  const described = resolveAttackAngle({ ...base, attackAngleDesc: 'Slightly down (−1° to −3°)', attackAngleDeg: -2 });
  assert(described.source === 'described' && described.deg === -2, 'descriptor resolves as described');

  // Numeric without descriptor = launch-monitor measurement.
  const measured = resolveAttackAngle({ ...base, attackAngleDeg: -3.2 });
  assert(measured.source === 'measured' && measured.deg === -3.2, 'numeric resolves as measured');

  // Measured ZERO is a real measurement, not absence.
  const measuredZero = resolveAttackAngle({ ...base, attackAngleDeg: 0 });
  assert(measuredZero.source === 'measured' && measuredZero.deg === 0, 'measured 0 stays measured');

  // Nothing → population prior, NOT neutral.
  const assumed = resolveAttackAngle(base);
  assert(assumed.source === 'assumed' && assumed.deg < 0, `absent AoA → negative prior (got ${assumed.deg})`);

  // 'Not sure' descriptor is NOT a description.
  const notSure = resolveAttackAngle({ ...base, attackAngleDesc: 'Not sure' });
  assert(notSure.source === 'assumed', "'Not sure' falls through to the prior");

  // Prior trends less negative as speed rises.
  assert(
    assumedAttackAngle(78) < assumedAttackAngle(110),
    `prior less negative at speed (${assumedAttackAngle(78)} vs ${assumedAttackAngle(110)})`
  );

  // Handicap conditioning: a verified 21+ handicap (e.g. via Grint) is
  // assumed steeper-down than a scratch at the same speed; never positive.
  assert(
    assumedAttackAngle(92, 'high_21plus') < assumedAttackAngle(92, 'scratch_plus'),
    `high hcp steeper than scratch (${assumedAttackAngle(92, 'high_21plus')} vs ${assumedAttackAngle(92, 'scratch_plus')})`
  );
  assert(assumedAttackAngle(115, 'scratch_plus') <= 0, 'prior clamped at 0 (never assumes hitting up)');
  assert(
    assumedAttackAngle(92) === assumedAttackAngle(92, 'mid_8to14'),
    'mid handicap matches the unconditioned prior'
  );

  // Asks reflect the gaps.
  const asks = missingDataAsks(base, assumed);
  assert(asks.includes('attack-angle') && asks.includes('spin-rate'), 'asks list AoA + spin when absent');
  const asksDescribed = missingDataAsks({ ...base, backspinRpm: 2400, launchAngleDeg: 13 }, described);
  assert(
    asksDescribed.includes('attack-angle-measured') && !asksDescribed.includes('spin-rate'),
    'described AoA still asks for a measured number; present spin is not asked for'
  );
}

console.log('\n[loft surface: continuity, monotonicity, anchors]');
{
  // No bucket cliffs: crossing the old −4° edge moves loft smoothly.
  const a = loftSurface(95, -3.9);
  const b = loftSurface(95, -4.1);
  assert(Math.abs(a - b) <= 0.25, `no jump across old bucket edge (${a} vs ${b})`);

  // Within the old slight-down bucket, different deliveries now differ.
  const shallow = loftSurface(95, -1.2);
  const steep = loftSurface(95, -3.8);
  assert(steep > shallow, `−3.8° gets more loft than −1.2° (${steep} vs ${shallow})`);

  // Monotone: more downward AoA → never less loft; more speed → never more.
  for (let aoa = -5; aoa < 5; aoa += 0.5) {
    if (loftSurface(95, aoa) < loftSurface(95, aoa + 0.5)) {
      assert(false, `AoA monotonicity broken at ${aoa}`);
      break;
    }
  }
  for (let sp = 75; sp < 115; sp += 2.5) {
    if (loftSurface(sp, 0) < loftSurface(sp + 2.5, 0)) {
      assert(false, `speed monotonicity broken at ${sp}`);
      break;
    }
  }
  assert(true, 'surface monotone in AoA and speed');

  // Edge clamping: outside the grid stays at the edge values.
  assert(loftSurface(95, -8) === loftSurface(95, -5), 'AoA clamps at −5');
  assert(loftSurface(140, 0) === loftSurface(112, 0), 'speed clamps at 112');
}

console.log('\n[proportional spin correction]');
{
  // 90 mph, level attack: spin window hi = 2,900 (+300 deadband). 3,400 rpm
  // = mild cut; 4,600 rpm = harder cut, capped at 1.5°.
  const base = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 2300 });
  const mild = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 3400 });
  const severe = calculateOptimalLoft({ speedMph: 90, aoaDeg: 0, spinRpm: 4600 });
  assert(mild < base, `high spin cuts loft (${mild} < ${base})`);
  assert(severe < mild, `more spin cuts harder (${severe} < ${mild})`);
  assert(base - severe <= 1.5, `cut capped at 1.5° (got ${base - severe})`);
}

console.log('\n[runEngine surfaces AoA source + data asks]');
{
  const profile = {
    source: 'manual' as const,
    clubSpeedMph: 92,
    dexterity: 'Right Handed' as const,
    needsDrawBias: false,
    spinCategory: 'ok' as const,
    handicap: 'mid_8to14',
  };
  const result = runEngine(profile as never, headsDbFull as never, shaftsJson as never);
  assert(result.aoa?.source === 'assumed', `no-data profile fits on assumed AoA (got ${result.aoa?.source})`);
  assert(
    Array.isArray(result.dataAsks) && result.dataAsks.includes('attack-angle'),
    'result carries the attack-angle ask'
  );
}

console.log('\n[conditions: tightly-bounded carry-vs-roll nudge]');
{
  // Near-optimal high-speed player (no spin data → zero correction).
  const base = calculateOptimalLoft({ speedMph: 100, aoaDeg: 0 });
  const firm = calculateOptimalLoft({ speedMph: 100, aoaDeg: 0, conditions: 'firm' });
  const soft = calculateOptimalLoft({ speedMph: 100, aoaDeg: 0, conditions: 'soft' });
  assert(firm < base && base < soft, `firm lowers loft, soft raises it (${firm} < ${base} < ${soft})`);
  assert(
    Math.abs(firm - base) <= 0.4 + 1e-9 && Math.abs(soft - base) <= 0.4 + 1e-9,
    'conditions nudge is ≤ 0.4°'
  );

  // Cap holds at the top end (≥110 mph → full speed factor).
  const fast = calculateOptimalLoft({ speedMph: 115, aoaDeg: 0 });
  const fastFirm = calculateOptimalLoft({ speedMph: 115, aoaDeg: 0, conditions: 'firm' });
  assert(Math.abs(fast - fastFirm) <= 0.4 + 1e-9, `nudge never exceeds 0.4° even at top speed (got ${(fast - fastFirm).toFixed(2)})`);

  // Below 90 mph there's no rollout to chase → no effect.
  const slow = calculateOptimalLoft({ speedMph: 82, aoaDeg: 0 });
  const slowFirm = calculateOptimalLoft({ speedMph: 82, aoaDeg: 0, conditions: 'firm' });
  assert(slowFirm === slow, 'no conditions effect below 90 mph');

  // GLARING WEAKNESS WINS: a big spin-driven loft cut suppresses conditions.
  const weak = calculateOptimalLoft({ speedMph: 92, aoaDeg: 0, spinRpm: 4600 });
  const weakFirm = calculateOptimalLoft({ speedMph: 92, aoaDeg: 0, spinRpm: 4600, conditions: 'firm' });
  assert(weakFirm === weak, 'conditions suppressed when a real launch/spin fix already moved loft ≥1°');

  // 'average' / undefined = exact no-op (live flow untouched).
  const avg = calculateOptimalLoft({ speedMph: 100, aoaDeg: 0, conditions: 'average' });
  assert(avg === base, "'average' / undefined conditions is a no-op");
}

// ─── Summary ───────────────────────────────────────────────────────────────
console.log('\n[descent: a bounded loft cross-check after launch and spin]');
{
  const d = getDescentTargets(108);
  // 108 mph, level attack, spin and launch inside the 105+ window.
  // 108 mph, level attack: spin window 2,300–2,900 rpm, launch about 10.6–13.6°.
  const loft = (landing?: number, spin = 2500, launch = 11, conditions?: 'firm' | 'average' | 'soft') =>
    calculateOptimalLoft({ speedMph: 108, aoaDeg: 0, spinRpm: spin, launchDeg: launch, conditions, landingAngleDeg: landing });
  const base = loft();
  assert(loft(d.hi + 3) === Math.max(base - 0.5, 8), 'steep descent, launch + spin in window → 0.5° less loft');
  assert(loft(d.lo - 3) === Math.min(base + 0.5, 14), 'flat descent → 0.5° more loft');
  assert(loft((d.lo + d.hi) / 2) === base, 'descent in window → no change');
  assert(loft(d.hi + 3, 3800) === loft(undefined, 3800), 'spin already cut the loft → descent adds nothing');
  const firm = getDescentTargets(108, 'firm'), soft = getDescentTargets(108, 'soft');
  assert(getDescentTargets(80).hi < d.hi, 'slower swings get a shallower window (about 1° per speed band)');
  assert(firm.lo < d.lo && soft.lo > d.lo, 'firm ground moves the window shallower, soft steeper');
  assert(loft(d.lo, 2500, 11, 'firm') === base, 'with descent measured, firmness acts through the window, not the conditions nudge');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
