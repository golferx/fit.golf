/**
 * Offline smoke tests for the Grint mapping layer. Run with:
 *
 *   npx tsx src/lib/grintMapping.test.ts
 *
 * Fixtures are shaped to match the example responses in the Grint sandbox
 * docs (https://api-sandbox.thegrint.com/documentation). When the OAuth
 * redirect is whitelisted we'll swap in a real round-trip integration
 * test, but until then this catches mapping regressions on every change.
 *
 * Exits with code 1 if any assertion fails so CI / pre-commit can use it.
 */

import {
  bucketHandicap,
  extractHandicap,
  extractHandicapIndex,
  mapDexterity,
  matchDriverFromBag,
  normaliseRounds,
  analyseRoundHistory,
  buildGrintPrefill,
  analyseDrivingFromHoles,
  normaliseScorecardHoles,
  mapGrintToKnownCarries,
  parseIronNumber,
} from './grintMapping';
import { normaliseEquipment } from './grint';
import headsDb from './heads.json';

let failed = 0;
let passed = 0;

function assert(cond: unknown, label: string, detail?: unknown) {
  if (cond) {
    passed++;
    return;
  }
  failed++;
  console.error(`  ✗ ${label}`);
  if (detail !== undefined) console.error('    got:', detail);
}

// ─── bucketHandicap ────────────────────────────────────────────────────────
console.log('\n[bucketHandicap]');
assert(bucketHandicap(-2.4) === 'scratch_plus', 'plus handicap → scratch_plus');
assert(bucketHandicap(0) === 'scratch_plus', 'zero → scratch_plus');
assert(bucketHandicap(0.9) === 'scratch_plus', '<1 → scratch_plus');
assert(bucketHandicap(1) === 'low_1to7', '1.0 → low_1to7');
assert(bucketHandicap(7) === 'low_1to7', '7 → low_1to7');
assert(bucketHandicap(7.1) === 'mid_8to14', '7.1 → mid_8to14');
assert(bucketHandicap(14) === 'mid_8to14', '14 → mid_8to14');
assert(bucketHandicap(14.5) === 'highMid_15to20', '14.5 → highMid_15to20');
assert(bucketHandicap(20.0) === 'highMid_15to20', '20.0 → highMid_15to20');
assert(bucketHandicap(20.1) === 'high_21plus', '20.1 → high_21plus');
assert(bucketHandicap('11.4') === 'mid_8to14', "'11.4' string → mid_8to14");
assert(bucketHandicap(null) === null, 'null → null');
assert(bucketHandicap('not a number') === null, 'garbage → null');

// ─── extractHandicapIndex (array-of-records shape, as the sandbox returns) ─
console.log('\n[extractHandicapIndex]');
// Array-of-records shape returned by /v4/users/current. Values are synthetic.
const arrayHandicapField = [
  {
    is_default: '1',
    is_valid: false,
    handicap: 11.8,
    trending: 11.8,
    handicap_text: '10~12',
    handicap_convention: 'WHS',
  },
];
const e1 = extractHandicapIndex(arrayHandicapField);
assert(e1?.index === 11.8, 'array → picks default record handicap (11.8)');
assert(e1?.record.handicap_convention === 'WHS', 'preserves convention');

// Multi-record array — should pick the default
const multiRecord = [
  { is_default: '0', handicap: 12.0, handicap_convention: 'GHAP' },
  { is_default: '1', handicap: 11.8, handicap_convention: 'WHS' },
];
assert(extractHandicapIndex(multiRecord)?.index === 11.8, 'multi-record → picks is_default=1');

// Falls back to trending if handicap is null
const trendOnly = [{ is_default: '1', handicap: null, trending: 7.2 }];
assert(extractHandicapIndex(trendOnly)?.index === 7.2, 'null handicap → falls back to trending');

// Legacy scalar shapes (docs example)
assert(extractHandicapIndex(11.4)?.index === 11.4, 'scalar number passes through');
assert(extractHandicapIndex('7.6')?.index === 7.6, 'scalar string parses');

// Edge cases
assert(extractHandicapIndex([]) === null, 'empty array → null');
assert(extractHandicapIndex(null) === null, 'null → null');
assert(extractHandicapIndex(undefined) === null, 'undefined → null');
assert(extractHandicapIndex('garbage') === null, 'unparseable string → null');

// ─── extractHandicap (full normalised shape) ───────────────────────────────
console.log('\n[extractHandicap — rich fields]');
const richHandicap = [
  {
    is_default: '1',
    is_valid: true,
    handicap: 11.8,
    trending: 10.1,
    lowest_handicap: '7.8',
    handicap_text: '10~12',
    handicap_convention: 'WHS',
    attest_per: '80',
  },
];
const fullHcp = extractHandicap(richHandicap);
assert(fullHcp?.index === 11.8, 'index extracted');
assert(fullHcp?.trending === 10.1, 'trending extracted');
assert(fullHcp?.lowestHandicap === 7.8, 'lowest_handicap parsed from string');
assert(fullHcp?.isValid === true, 'isValid boolean preserved');
assert(fullHcp?.convention === 'WHS', 'convention preserved');
assert(fullHcp?.attestPct === 80, 'attest_per parsed');
assert(fullHcp?.displayText === '10~12', 'handicap_text preserved');

// ─── mapDexterity ──────────────────────────────────────────────────────────
console.log('\n[mapDexterity]');
assert(mapDexterity('Right') === 'Right Handed', '"Right" → Right Handed');
assert(mapDexterity('right') === 'Right Handed', 'lowercase → Right Handed');
assert(mapDexterity('LEFT') === 'Left Handed', 'uppercase → Left Handed');
assert(mapDexterity(undefined) === null, 'undefined → null');
assert(mapDexterity('ambidextrous') === null, 'unknown → null');

// ─── matchDriverFromBag ────────────────────────────────────────────────────
console.log('\n[matchDriverFromBag]');
const heads = headsDb.heads as { id: string; brand: string; model: string }[];

const m1 = matchDriverFromBag({ brand: 'TaylorMade', model: 'Qi4D Max' }, { heads });
assert(m1 !== null, 'TaylorMade Qi4D Max matches a current head', m1);
assert(m1?.source === 'current', 'matched against current catalog');

const m2 = matchDriverFromBag({ brand: 'TaylorMade', model: 'Stealth 2 Plus' }, { heads });
assert(m2 !== null, 'TaylorMade Stealth 2 Plus matches a historical driver', m2);
assert(m2?.source === 'historical', 'matched against historical list');

const m3 = matchDriverFromBag({ brand: 'Ping', model: 'G440 Max' }, { heads });
assert(m3 !== null, 'Ping G440 Max matches', m3);

const m4 = matchDriverFromBag({ brand: 'Afinity', model: 'X-PLODE' }, { heads });
assert(m4 === null, 'Unknown brand returns null');

const m5 = matchDriverFromBag(undefined, { heads });
assert(m5 === null, 'undefined driver returns null');

// Punctuation/whitespace robustness
const m6 = matchDriverFromBag({ brand: 'TAYLORMADE', model: 'qi4d-max' }, { heads });
assert(m6 !== null, 'Case + punctuation insensitive');
assert(m6?.id === m1?.id, 'Same match regardless of formatting');

// ─── normaliseEquipment ────────────────────────────────────────────────────
console.log('\n[normaliseEquipment] (docs example fixture + characteristics)');
const eqFixture = {
  data: {
    team: '120',
    hand: 'Right',
    equipments: [
      {
        equipment_id: '1087',
        name: 'X-PLODE',
        club_distance: 200,
        category: { category_id: '2', name: 'Fairway Woods' },
        brand: { brand_id: '9', name: 'Afinity' },
        characteristic: [{ characteristic_id: '0', value_id: '4', value: '7W' }],
      },
      {
        equipment_id: '999',
        name: 'Qi4D Max',
        club_distance: 245,
        category: { category_id: '1', name: 'Drivers' },
        brand: { brand_id: '5', name: 'TaylorMade' },
        characteristic: [
          { characteristic_id: '0', value_id: '1', value: '10.5°' },
          { characteristic_id: '1', value_id: '2', value: 'Stiff' },
          { characteristic_id: '2', value_id: '3', value: '45.75 in' },
        ],
      },
    ],
  },
};
const eqNorm = normaliseEquipment(eqFixture);
assert(eqNorm.hand === 'Right', 'hand pulled through');
assert(eqNorm.driver?.brand === 'TaylorMade', 'driver brand picked from Drivers category');
assert(eqNorm.driver?.model === 'Qi4D Max', 'driver model picked from Drivers category');
assert(eqNorm.driver?.distanceYds === 245, 'driver club_distance pulled through');
assert(eqNorm.driver?.loftDeg === 10.5, 'loft parsed from characteristic value');
assert(eqNorm.driver?.flex === 'Stiff', 'flex parsed from characteristic value');
assert(eqNorm.driver?.lengthIn === 45.75, 'shaft length parsed from "45.75 in"');
assert(eqNorm.fullList.length === 2, 'fullList includes both clubs');
assert(eqNorm.fullList[0].distanceYds === 200, 'fullList preserves club_distance');

// Fuller characteristic extraction — shaft model + lie + length
const eqRich = normaliseEquipment({
  data: {
    hand: 'Right',
    equipments: [
      {
        equipment_id: '5',
        name: 'Qi35 LS',
        category: { name: 'Drivers' },
        brand: { name: 'TaylorMade' },
        characteristic: [
          { value: '9°' },
          { value: 'X-Stiff' },
          { value: 'Fujikura Ventus Black 6' },
          { value: '45.5 in' },
          { value: '58°' },
        ],
      },
    ],
  },
});
assert(eqRich.driver?.loftDeg === 9, 'rich: loft 9°');
assert(eqRich.driver?.flex === 'X-Stiff', 'rich: X-Stiff flex');
assert(eqRich.driver?.shaftModel === 'Fujikura Ventus Black 6', 'rich: shaft model captured');
assert(eqRich.driver?.lengthIn === 45.5, 'rich: length 45.5 in');
assert(eqRich.driver?.lieDeg === 58, 'rich: lie 58° (distinct from loft range)');

// Edge cases on parsing
const lowerLoft = normaliseEquipment({
  data: {
    hand: 'Right',
    equipments: [
      {
        equipment_id: '1',
        name: 'X',
        category: { name: 'Drivers' },
        brand: { name: 'Y' },
        characteristic: [{ value: '9 degrees' }, { value: 'X-Stiff' }],
      },
    ],
  },
});
assert(lowerLoft.driver?.loftDeg === 9, 'loft "9 degrees" parsed → 9');
assert(lowerLoft.driver?.flex === 'X-Stiff', 'X-Stiff label matched');

// Loft outside reasonable range should NOT be parsed (e.g. shaft length)
const badLoft = normaliseEquipment({
  data: {
    hand: 'Right',
    equipments: [
      {
        equipment_id: '1',
        name: 'X',
        category: { name: 'Drivers' },
        brand: { name: 'Y' },
        characteristic: [{ value: '45.75' }],
      },
    ],
  },
});
assert(badLoft.driver?.loftDeg === undefined, '45.75 is outside 7-16° range → not loft');

// ─── normaliseRounds + analyseRoundHistory ────────────────────────────────
console.log('\n[normaliseRounds + analyseRoundHistory]');
const today = new Date();
const dayOffset = (n: number) =>
  new Date(today.getTime() - n * 86400000).toISOString().slice(0, 10);

// 12 rounds: erratic mid-handicap with poor fairway hits and improving
// recently. Mostly Blue tees on a 132-slope course — typicalTees → 'Blue'
// and teeDistanceProfile → 'back'.
const rawRounds = Array.from({ length: 12 }, (_, i) => ({
  score_id: String(1000 + i),
  date: dayOffset(i * 7),
  total_holes_played: '18',
  tees: i < 9 ? 'Blue' : 'White',
  slope: 132,
  rating: 71.1,
  course: { course_id: '741', name: 'Sample Hills GC' },
  used_for_handicap: '1',
  // Diffs trend down in last 5 (improving)
  handicap_differential: i < 5 ? String(8.0 + i * 0.2) : String(11.5 + (i - 5) * 0.4),
  stats: {
    score: 88 + (i % 3) * 4 - (i < 5 ? 2 : 0), // erratic
    putts: 33 + (i % 2),
    gir: 28 + (i % 4) * 2,
    fairway: 32 + (i % 5) * 2, // < 50% always → high forgiveness hint
    ob: i % 4 === 0 ? 2 : 1,
    bogey_on: 50,
  },
}));
const rounds = normaliseRounds(rawRounds);
assert(rounds.length === 12, 'all 12 rounds normalised');
assert(rounds[0].score === 88 + (0 % 3) * 4 - 2, 'first round score correct');
assert(rounds[0].tees === 'Blue', 'tee box parsed through');
assert(rounds[0].slope === 132, 'slope parsed through');
assert(rounds[0].rating === 71.1, 'rating parsed through');
assert(rounds[0].courseId === '741', 'courseId parsed through');
assert(rounds[0].usedForHandicap === true, 'used_for_handicap "1" parsed as true');

const signals = analyseRoundHistory(rounds);
assert(signals.typicalTees === 'Blue', `typicalTees → Blue (got ${signals.typicalTees})`);
assert(
  (signals.typicalTeesPct ?? 0) >= 50,
  `typicalTeesPct >= 50 (got ${signals.typicalTeesPct})`
);
assert(
  signals.teeDistanceProfile === 'back',
  `teeDistanceProfile → back (got ${signals.teeDistanceProfile})`
);
assert(signals.avgCourseSlope === 132, 'avgCourseSlope computed');
assert(
  signals.avgCourseRating !== null && Math.abs(signals.avgCourseRating - 71.1) < 0.01,
  `avgCourseRating computed (got ${signals.avgCourseRating})`
);
assert(signals.sampleSize === 12, 'sampleSize correct');
assert(signals.fullRoundCount === 12, 'fullRoundCount correct');
assert(signals.avgFairwayPct !== null && signals.avgFairwayPct < 50, 'avg fairway < 50%');
assert(signals.forgivenessHint === 'high', 'forgivenessHint = high (low fairway %)', signals.forgivenessHint);
assert(signals.trend === 'improving', 'trend = improving (recent diffs lower)', signals.trend);
assert(signals.daysSinceLastRound !== null && signals.daysSinceLastRound <= 1, 'daysSinceLastRound recent');

// Empty input
const emptySignals = analyseRoundHistory([]);
assert(emptySignals.sampleSize === 0, 'empty input → sampleSize 0');
assert(emptySignals.trend === 'unknown', 'empty input → trend unknown');

// Real-world: user who only enters total scores (Grint returns 0 for
// every per-hole stat). Without the untracked-detection logic this
// would falsely set forgivenessHint='high' for every such user.
const untrackedRaw = Array.from({ length: 18 }, (_, i) => ({
  score_id: String(2000 + i),
  date: dayOffset(i * 7),
  total_holes_played: '18',
  handicap_differential: String(8 + (i % 4) * 1.5),
  // Score varies, but per-hole stats all zero — sandbox scenario
  stats: { score: 82 + (i % 5) * 2, putts: 0, gir: 0, fairway: 0, ob: 0, bogey_on: 0 },
}));
const untrackedSignals = analyseRoundHistory(normaliseRounds(untrackedRaw));
assert(
  untrackedSignals.forgivenessHint === 'neutral' || untrackedSignals.forgivenessHint === 'medium',
  `untracked stats → neutral or medium (got ${untrackedSignals.forgivenessHint})`,
  untrackedSignals
);
assert(untrackedSignals.avgScore !== null, 'avg score still computed from untracked rounds');
assert(untrackedSignals.consistency !== 'unknown', 'consistency still computed from handicap_differential');

// ─── Fix: tracked-only averaging + weighting + handicap guard ──────────────
console.log('\n[tracked-only stats · sample weighting · handicap guard]');

// Mixed: 5 genuinely tracked rounds (high fairway %) + 5 total-score entries
// (Grint returns all-zero stats). The zeros must NOT contaminate the average.
const mixedRaw = [
  ...Array.from({ length: 5 }, (_, i) => ({
    score_id: String(3000 + i), date: dayOffset(i * 7), total_holes_played: '18',
    handicap_differential: String(3 + (i % 3)), is_total_score: false,
    stats: { score: 74 + (i % 3), putts: 30 + (i % 2), gir: 70 + (i % 4), fairway: 82 + (i % 4), ob: 0, bogey_on: 60 },
  })),
  ...Array.from({ length: 5 }, (_, i) => ({
    score_id: String(3100 + i), date: dayOffset((i + 5) * 7), total_holes_played: '18',
    handicap_differential: String(3 + (i % 3)), is_total_score: true,
    stats: { score: 78 + (i % 3), putts: 0, gir: 0, fairway: 0, ob: 0, bogey_on: 0 },
  })),
];
const mixedSignals = analyseRoundHistory(normaliseRounds(mixedRaw));
assert(mixedSignals.trackedRoundCount === 5, `only 5 tracked rounds counted (got ${mixedSignals.trackedRoundCount})`);
assert(
  mixedSignals.avgFairwayPct !== null && mixedSignals.avgFairwayPct > 75,
  `fairway% reflects tracked rounds only, not contaminated by zeros (got ${mixedSignals.avgFairwayPct})`
);
assert(mixedSignals.forgivenessHint !== 'high', `clean high fairway% → not 'high' forgiveness (got ${mixedSignals.forgivenessHint})`);

// Handicap guard: genuinely low fairway, but a 2.4 index is never pushed to 'high'.
const lowFairwayRaw = Array.from({ length: 6 }, (_, i) => ({
  score_id: String(3200 + i), date: dayOffset(i * 7), total_holes_played: '18',
  handicap_differential: String(2 + (i % 2)), is_total_score: false,
  stats: { score: 72 + (i % 3), putts: 29 + (i % 2), gir: 60 + (i % 4), fairway: 30 + (i % 4), ob: 0, bogey_on: 50 },
}));
const lowFairway = normaliseRounds(lowFairwayRaw);
assert(analyseRoundHistory(lowFairway).forgivenessHint === 'high', 'same low-fairway rounds without a handicap → high (baseline)');
assert(analyseRoundHistory(lowFairway, 2.4).forgivenessHint !== 'high', `index 2.4 caps below 'high' (got ${analyseRoundHistory(lowFairway, 2.4).forgivenessHint})`);

// Low-sample weighting: 2 tracked low-fairway rounds → softened to
// 'medium' (still advises, not disregarded), confidence 0.5.
const fewRaw = Array.from({ length: 2 }, (_, i) => ({
  score_id: String(3300 + i), date: dayOffset(i * 7), total_holes_played: '18',
  handicap_differential: String(14 + (i % 2)), is_total_score: false,
  stats: { score: 95 + (i % 3), putts: 34 + (i % 2), gir: 18 + (i % 4), fairway: 30 + (i % 4), ob: 1, bogey_on: 80 },
}));
const few = analyseRoundHistory(normaliseRounds(fewRaw));
assert(few.trackedRoundCount === 2, `2 tracked rounds (got ${few.trackedRoundCount})`);
assert(Math.abs(few.sampleConfidence - 0.5) < 1e-9, `sampleConfidence 0.5 (got ${few.sampleConfidence})`);
assert(few.forgivenessHint === 'medium', `low sample softens 'high' → 'medium' but still advises (got ${few.forgivenessHint})`);

// Unmatched driver: a Titleist TS2 (not in catalog) is still surfaced.
const unmatchedEq = {
  hand: 'Left',
  driver: { brand: 'Titleist', model: 'TS2' },
  fullList: [{ category: 'Driver', brand: 'Titleist', name: 'TS2' }],
} as unknown as Parameters<typeof buildGrintPrefill>[0]['equipment'];
const tsPrefill = buildGrintPrefill({ profile: { handicap_index: 13.7 }, equipment: unmatchedEq, rounds: [], headsDb: { heads } });
assert(tsPrefill.currentDriver === 'Titleist TS2', `unmatched driver surfaced as raw name (got ${tsPrefill.currentDriver})`);
assert(tsPrefill.currentDriverMatched === false, 'currentDriverMatched=false for an unmatched driver');
assert(!tsPrefill.currentDriverId, 'no catalog id assigned to an unmatched driver');
assert(tsPrefill.rationaleSnippet.includes('Titleist TS2'), 'rationale snippet names the unmatched driver', tsPrefill.rationaleSnippet);

// ─── Fairway% + score trends (recent vs prior) ─────────────────────────────
console.log('\n[fairway + score trends]');

// 8 tracked rounds, newest-first by date. Newer rounds (low offset) hit MORE
// fairways and shoot LOWER scores → both improving.
const trendRaw = Array.from({ length: 8 }, (_, i) => ({
  score_id: String(4000 + i), date: dayOffset(i * 7), total_holes_played: '18',
  handicap_differential: String(10 + i), is_total_score: false,
  stats: {
    score: 80 + i * 1.5,        // newest lowest → improving (lower better)
    putts: 32 + (i % 2),
    gir: 40 - i,
    fairway: 70 - i * 3,        // newest highest → improving (higher better)
    ob: 0,
    bogey_on: 55 + i * 2,
  },
}));
const trendSignals = analyseRoundHistory(normaliseRounds(trendRaw));
assert(trendSignals.fairwayTrend === 'improving', `fairway trend improving (got ${trendSignals.fairwayTrend})`);
assert(trendSignals.scoreTrend === 'improving', `score trend improving (got ${trendSignals.scoreTrend})`);
assert(trendSignals.avgBogeyOnPct !== null, 'avgBogeyOnPct computed over tracked rounds');

// Reverse the trajectory → both declining.
const declineRaw = Array.from({ length: 8 }, (_, i) => ({
  score_id: String(4100 + i), date: dayOffset(i * 7), total_holes_played: '18',
  handicap_differential: String(10 + i), is_total_score: false,
  stats: { score: 95 - i * 1.5, putts: 32, gir: 30, fairway: 45 + i * 3, ob: 0, bogey_on: 70 },
}));
const declineSignals = analyseRoundHistory(normaliseRounds(declineRaw));
assert(declineSignals.fairwayTrend === 'declining', `fairway trend declining (got ${declineSignals.fairwayTrend})`);
assert(declineSignals.scoreTrend === 'declining', `score trend declining (got ${declineSignals.scoreTrend})`);

// Below the minimum sample → unknown (don't read noise).
const tinyTrend = analyseRoundHistory(normaliseRounds(trendRaw.slice(0, 4)));
assert(tinyTrend.fairwayTrend === 'unknown', `4 rounds → fairway trend unknown (got ${tinyTrend.fairwayTrend})`);
assert(tinyTrend.scoreTrend === 'unknown', `4 rounds → score trend unknown (got ${tinyTrend.scoreTrend})`);

// Total-score rounds must not feed the fairway trend (only tracked rounds).
const trendMixed = analyseRoundHistory(
  normaliseRounds([
    ...trendRaw,
    ...Array.from({ length: 4 }, (_, i) => ({
      score_id: String(4200 + i), date: dayOffset((i + 8) * 7), total_holes_played: '18',
      handicap_differential: String(18 + i), is_total_score: true,
      stats: { score: 90, putts: 0, gir: 0, fairway: 0, ob: 0, bogey_on: 0 },
    })),
  ])
);
assert(trendMixed.fairwayTrend === 'improving', `fairway trend ignores total-score rounds (got ${trendMixed.fairwayTrend})`);

// ─── buildGrintPrefill (end-to-end) ────────────────────────────────────────
console.log('\n[buildGrintPrefill]');
const prefill = buildGrintPrefill({
  profile: { handicap_index: 11.4 },
  equipment: eqNorm,
  rounds,
  headsDb: { heads },
});
assert(prefill.handicap === 'mid_8to14', 'handicap bucketed correctly');
assert(prefill.handicapIndexRaw === 11.4, 'raw handicap preserved');
assert(prefill.dexterity === 'Right Handed', 'dexterity from equipment.hand');
assert(!!prefill.currentDriverId, 'driver matched in current catalog');
assert(prefill.currentDriverDistanceYds === 245, 'driver distance flows through to prefill');
assert(prefill.currentLoftDeg === 10.5, 'driver loft flows through to prefill');
assert(prefill.currentShaftFlex === 'Stiff', 'driver flex flows through to prefill');
assert((prefill.bag?.length ?? 0) === 2, 'bag preserved');
assert(prefill.signals.forgivenessHint === 'high', 'signals propagate through');
assert(prefill.signals.typicalTees === 'Blue', 'tee profile flows to prefill');
assert(
  prefill.rationaleSnippet.includes('11.4'),
  'rationale snippet includes handicap',
  prefill.rationaleSnippet
);
assert(
  prefill.rationaleSnippet.includes('10.5'),
  'rationale snippet includes driver loft',
  prefill.rationaleSnippet
);
assert(
  prefill.rationaleSnippet.includes('245'),
  'rationale snippet includes driver distance',
  prefill.rationaleSnippet
);
assert(
  prefill.rationaleSnippet.includes('forgiveness') ||
    prefill.rationaleSnippet.includes('forgive'),
  'rationale snippet calls out forgiveness for high-hint case',
  prefill.rationaleSnippet
);

// ─── Sandbox-shaped response end-to-end ────────────────────────────────────
console.log('\n[sandbox-shaped response → buildGrintPrefill]');
// Mirrors the response SHAPE the sandbox returns for a total-score-only user:
// array handicap field, empty bag, lowercase hand, and rounds whose per-hole
// stats are all zero. All values are synthetic. If buildGrintPrefill produces
// sensible output against this, we're good against real users with the same
// data-entry habits.
const sandboxProfile = {
  // handicap field as ARRAY (not scalar) — the real Grint shape
  handicap: [
    {
      is_default: '1',
      is_valid: false,
      handicap: 11.8,
      trending: 11.8,
      handicap_text: '10~12',
      handicap_convention: 'WHS',
    },
  ],
};
const sandboxEquipment = normaliseEquipment({
  data: { team: '', team_brand: {}, hand: 'right', equipments: [] },
});
// 21 rounds, all with zero per-hole stats (synthetic differentials)
const sandboxRounds = normaliseRounds(
  Array.from({ length: 21 }, (_, i) => ({
    score_id: String(9000 + i),
    date: dayOffset(i * 5),
    total_holes_played: '18',
    // Generated, not recorded: a spread of 9.5–16.4 from a fixed formula.
    handicap_differential: String((9.5 + ((i * 37) % 70) / 10).toFixed(1)),
    stats: { score: 85 - (i % 8), putts: 0, gir: 0, fairway: 0, ob: 0, bogey_on: 0 },
  }))
);
const sandboxPrefill = buildGrintPrefill({
  profile: sandboxProfile,
  equipment: sandboxEquipment,
  rounds: sandboxRounds,
  headsDb: { heads },
});
assert(sandboxPrefill.handicapIndexRaw === 11.8, `handicap parsed from array (got ${sandboxPrefill.handicapIndexRaw})`);
assert(sandboxPrefill.handicap === 'mid_8to14', 'handicap bucketed correctly');
assert(sandboxPrefill.dexterity === 'Right Handed', 'lowercase "right" mapped');
assert(
  sandboxPrefill.signals.forgivenessHint !== 'high',
  `forgivenessHint not 'high' for zero-stats user (got ${sandboxPrefill.signals.forgivenessHint})`
);
assert(
  sandboxPrefill.rationaleSnippet.includes('11.8'),
  'rationale snippet uses verified handicap',
  sandboxPrefill.rationaleSnippet
);
// Critical: snippet must NOT surface zero stats as facts — the LLM
// would generate misleading "0% fairway" rationale text.
assert(
  !sandboxPrefill.rationaleSnippet.includes('fairways 0%'),
  'snippet omits zero fairway% when stats are unentered',
  sandboxPrefill.rationaleSnippet
);
assert(
  !sandboxPrefill.rationaleSnippet.includes('GIR 0%'),
  'snippet omits zero GIR% when stats are unentered',
  sandboxPrefill.rationaleSnippet
);
// Score average is fine — it's directly entered for every round
assert(
  sandboxPrefill.rationaleSnippet.includes('avg score'),
  'snippet still includes avg score when per-hole stats are missing',
  sandboxPrefill.rationaleSnippet
);

// ─── analyseDrivingFromHoles ────────────────────────────────────────────────
console.log('\n[analyseDrivingFromHoles]');

// Helper: build N rounds of 18 holes (4 par3, 10 par4, 4 par5) where the
// player scores `drivingOver` over par on driving holes and `par3Over` on par 3s.
function buildHoleRounds(n: number, drivingOver: number, par3Over: number) {
  const rounds = [];
  for (let i = 0; i < n; i++) {
    const holes = [];
    for (let h = 0; h < 4; h++) holes.push({ par: 3, score: 3 + par3Over });
    for (let h = 0; h < 10; h++) holes.push({ par: 4, score: 4 + drivingOver });
    for (let h = 0; h < 4; h++) holes.push({ par: 5, score: 5 + drivingOver });
    rounds.push({ holes });
  }
  return rounds;
}

// Tee-game weakness: driving holes 1.0 over, par 3s 0.2 over → diff 0.8
const weak = analyseDrivingFromHoles(buildHoleRounds(3, 1.0, 0.2));
assert(weak.difficulty === 'tee-game-weakness', `driving 1.0 vs par3 0.2 → tee-game-weakness (got ${weak.difficulty})`);
assert(weak.differential !== null && weak.differential > 0.4, 'differential > 0.4');

// Balanced: similar over-par on both → neutral
const balanced = analyseDrivingFromHoles(buildHoleRounds(3, 0.5, 0.5));
assert(balanced.difficulty === 'neutral', `even scoring → neutral (got ${balanced.difficulty})`);

// Strong tee game: driving better than par 3s → neutral (not a weakness)
const strong = analyseDrivingFromHoles(buildHoleRounds(3, 0.3, 0.9));
assert(strong.difficulty === 'neutral', `driving better than par3 → neutral (got ${strong.difficulty})`);

// Insufficient sample → unknown
const tiny = analyseDrivingFromHoles(buildHoleRounds(0, 1, 0));
assert(tiny.difficulty === 'unknown', 'no holes → unknown');
const onePar3Round = analyseDrivingFromHoles([{ holes: [{ par: 3, score: 4 }, { par: 4, score: 5 }] }]);
assert(onePar3Round.difficulty === 'unknown', 'tiny sample → unknown');

// normaliseScorecardHoles — handles {men/ladies} par + nested hole_scores
const normHoles = normaliseScorecardHoles([
  { number: 1, par: { men: '4', ladies: '5' }, hole_scores: [{ score: 5, putts: 2 }] },
  { number: 2, par: { men: '3', ladies: '3' }, hole_scores: [{ score: 3, putts: 1 }] },
  { number: 3, par: { men: '5', ladies: '5' }, hole_scores: [{ score: 0, putts: 0 }] }, // unplayed
]);
assert(normHoles.length === 3, 'all holes with valid par normalised');
assert(normHoles[0].par === 4, "men's par used by default");
assert(normHoles[0].score === 5, 'score read from hole_scores[0]');
// And it should feed analyseDrivingFromHoles cleanly (unplayed hole score=0 ignored)
const fromNorm = analyseDrivingFromHoles([{ holes: normHoles }]);
assert(fromNorm.difficulty === 'unknown', 'single short scorecard → unknown (expected, tiny sample)');

// ─── mapGrintToKnownCarries — bag distances → carry anchors ────────────────
console.log('\n[mapGrintToKnownCarries]');
{
  const eq = (over: {
    driver?: { brand?: string; model?: string; distanceYds?: number };
    fullList: Array<{
      equipmentId: number;
      category: string;
      brand: string;
      name: string;
      distanceYds?: number;
    }>;
  }) =>
    mapGrintToKnownCarries({
      hand: 'Right',
      driver: over.driver ?? { brand: 'TaylorMade', model: 'Qi10', distanceYds: 245 },
      fullList: over.fullList,
    });

  // Happy path: driver + two woods + hybrid + per-iron entries.
  const full = eq({
    fullList: [
      { equipmentId: 1, category: 'Fairway Woods', brand: 'Ping', name: '3 Wood', distanceYds: 225 },
      { equipmentId: 2, category: 'Fairway Woods', brand: 'Ping', name: '5 Wood', distanceYds: 210 },
      { equipmentId: 3, category: 'Hybrids', brand: 'Titleist', name: '4 Hybrid', distanceYds: 200 },
      { equipmentId: 4, category: 'Irons', brand: 'Mizuno', name: '4 Iron', distanceYds: 185 },
      { equipmentId: 5, category: 'Irons', brand: 'Mizuno', name: '7 Iron', distanceYds: 160 },
      { equipmentId: 6, category: 'Wedges', brand: 'Vokey', name: '56', distanceYds: 95 },
    ],
  });
  assert(full?.driverCarryYds === 245, `driver carry mapped (got ${full?.driverCarryYds})`);
  assert(full?.topSlotCarryYds === 225, `longest wood → top slot (got ${full?.topSlotCarryYds})`);
  assert(full?.midCarryYds === 210, `next wood beats hybrid for mid (got ${full?.midCarryYds})`);
  assert(full?.longestIron === '4-iron', `lowest iron number wins (got ${full?.longestIron})`);
  assert(full?.longestIronCarryYds === 185, `longest iron carry mapped (got ${full?.longestIronCarryYds})`);

  // Set-style iron entry gives the label without a distance.
  const setStyle = eq({
    fullList: [
      { equipmentId: 1, category: 'Irons', brand: 'TaylorMade', name: 'P790 5-PW' },
    ],
  });
  assert(setStyle?.longestIron === '5-iron', `"5-PW" set parses to 5-iron (got ${setStyle?.longestIron})`);
  assert(setStyle?.longestIronCarryYds === undefined, 'set entry without distance → no carry');

  // Ordering guard: a 3-wood "longer" than the driver is dropped, not imported.
  const bad = eq({
    fullList: [
      { equipmentId: 1, category: 'Fairway Woods', brand: 'Ping', name: '3 Wood', distanceYds: 260 },
    ],
  });
  assert(
    bad?.driverCarryYds === 245 && bad?.topSlotCarryYds === undefined,
    'wood outdriving the driver is dropped by the ordering guard'
  );

  // Implausible distances filtered; nothing usable → undefined.
  const junk = eq({
    driver: { distanceYds: 450 },
    fullList: [
      { equipmentId: 1, category: 'Fairway Woods', brand: 'X', name: '3W', distanceYds: 12 },
    ],
  });
  assert(junk === undefined, 'all-implausible bag maps to undefined');
  assert(mapGrintToKnownCarries(null) === undefined, 'null equipment → undefined');

  // 2-iron: carry imports, label does not (outside the 3-7 enum).
  const twoIron = eq({
    fullList: [
      { equipmentId: 1, category: 'Irons', brand: 'X', name: '2 Iron', distanceYds: 200 },
    ],
  });
  assert(twoIron?.longestIron === undefined, '2-iron label outside enum is skipped');
  assert(twoIron?.longestIronCarryYds === 200, '2-iron carry still imports');
}

console.log('\n[parseIronNumber]');
{
  assert(parseIronNumber('4 Iron') === 4, '"4 Iron"');
  assert(parseIronNumber('4-iron') === 4, '"4-iron"');
  assert(parseIronNumber('P790 4i') === 4, '"P790 4i"');
  assert(parseIronNumber('Apex 5-PW') === 5, 'set-style "5-PW"');
  assert(parseIronNumber('Sand Wedge') === undefined, 'non-iron name → undefined');
}

// ─── Summary ───────────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
