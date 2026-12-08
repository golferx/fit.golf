/**
 * The Grint panel: what a connection fills in, the rows that describe it,
 * answers the golfer already gave being kept, and the round-stat lines.
 *
 *   npx tsx src/lib/grintPanel.test.ts
 */
import {
  formatIndex,
  planDriverPrefill,
  planBagPrefill,
  planShaftPrefill,
  roundStats,
  roundEffect,
} from './grintPanel';
import { answered, draftHas, field, restoreDraft, type DraftField } from './formDraft';
import { estimateSpeedFromDistance } from './fittingEngine';
import type { GrintPrefill, RoundHistorySignals } from './grintMapping';
import type { GrintSignals } from './types';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

const noRounds: RoundHistorySignals = {
  sampleSize: 0, fullRoundCount: 0, trackedRoundCount: 0, sampleConfidence: 0,
  avgScore: null, avgFairwayPct: null, avgGirPct: null, avgPutts: null, avgOb: null,
  trend: 'unknown', fairwayTrend: 'unknown', scoreTrend: 'unknown', avgBogeyOnPct: null,
  consistency: 'unknown', daysSinceLastRound: null, forgivenessHint: 'neutral',
  avgCourseSlope: null, avgCourseRating: null,
};

// Invented values, not a real account.
const full: GrintPrefill = {
  handicap: 'mid_8to14',
  handicapIndexRaw: 11.84,
  dexterity: 'Right Handed',
  currentDriver: 'Example Brand Model 9',
  currentDriverId: 'example-model-9',
  currentDriverMatched: true,
  currentDriverDistanceYds: 240,
  currentLoftDeg: 10.5,
  currentShaftModel: 'Example Shaft 6',
  currentShaftFlex: 'S',
  knownCarries: { driverCarryYds: 230, topSlotCarryYds: 210, midCarryYds: 195, longestIron: '4-iron', longestIronCarryYds: 180 },
  signals: noRounds,
  rationaleSnippet: '',
};

const rowUse = (rows: { key: string; use: string }[], key: string) => rows.find((r) => r.key === key)?.use ?? '(no row)';

console.log('[handicap index display]');
assert(formatIndex(-2.4) === '+2.4', 'a plus handicap shows with a +');
assert(formatIndex(11.84) === '11.8', 'one decimal');

console.log('\n[driver: a fresh form takes everything The Grint has]');
{
  const { fills, rows } = planDriverPrefill(full, null);
  const mph = estimateSpeedFromDistance(240);
  assert(fills.hcp === 'mid_8to14', 'handicap filled');
  assert(fills.dex === 'Right Handed', 'hand filled');
  assert(fills.curId === 'example-model-9', 'matched driver filled');
  assert(fills.curLoft === '10.5', 'loft filled');
  assert(fills.curShaft === 'Example Shaft 6', 'shaft filled');
  assert(fills.speed === String(mph), 'speed estimated from driver distance');
  assert(rowUse(rows, 'handicap') === 'Fills in Handicap: 8–14', 'handicap row says where it went');
  assert(rows.find((r) => r.key === 'handicap')?.value === '11.8 index', 'handicap row shows the index');
  assert(rowUse(rows, 'distance') === `Sets club speed to ${mph} mph, an estimate`, 'distance row says it is an estimate');
  assert(rows.find((r) => r.key === 'shaft')?.value === 'Example Shaft 6 (S)', 'shaft row shows the flex');
}

console.log('\n[driver: answers already given are kept]');
{
  const draft = { hcp: 'low_1to7', speed: '101', curLoft: '9', dex: 'Left Handed' };
  const { fills, rows } = planDriverPrefill(full, draft);
  assert(fills.hcp === undefined && rowUse(rows, 'handicap') === 'Kept your answer', 'typed handicap kept');
  assert(fills.speed === undefined && rowUse(rows, 'distance') === 'Not used: you entered your own speed', 'typed speed kept');
  assert(fills.curLoft === undefined && rowUse(rows, 'loft') === 'Kept your answer', 'typed loft kept');
  assert(fills.dex === undefined && rowUse(rows, 'hand') === 'Kept your answer', 'a left-handed answer is kept');
  assert(fills.curId === 'example-model-9', 'unanswered fields still fill');
}
{
  const { fills } = planDriverPrefill(full, { speedMode: 'distance', distance: '250' });
  assert(fills.speed === undefined, 'a typed driver distance also counts as a speed answer');
}
{
  const { fills } = planDriverPrefill(full, { dex: 'Right Handed' });
  assert(fills.dex === 'Right Handed', 'the right-handed default is not an answer');
}

console.log('\n[driver: what is not used says so]');
{
  const { fills, rows } = planDriverPrefill({ ...full, currentDriverMatched: false, currentDriverId: undefined }, null);
  assert(fills.curId === undefined, 'an unmatched driver is not filled');
  assert(rowUse(rows, 'driver') === 'Not in our catalog, so not filled in', 'and the row says why');
}

console.log('\n[top of bag: carries]');
{
  const { fills, rows } = planBagPrefill(full, { driverCarry: '245' });
  assert(fills.driverCarry === undefined && rowUse(rows, 'driverCarry') === 'Kept your answer', 'typed driver carry kept');
  assert(fills.belowCarry === '210' && fills.midCarry === '195', 'other carries filled');
  assert(fills.longType === '4-iron' && fills.longCarry === '180', 'longest iron and its carry filled');
  assert(rows.find((r) => r.key === 'longIron')?.value === '4-iron, 180 yds carry', 'longest-iron row reads naturally');
}

console.log('\n[shaft only]');
{
  const { fills, rows } = planShaftPrefill(full, { currentHeadId: 'other-head' });
  assert(fills.handicap === 'mid_8to14', 'handicap always goes in (there is no handicap question)');
  assert(rowUse(rows, 'handicap').startsWith('Used to estimate your attack angle'), 'and the row says what it does');
  assert(fills.currentHeadId === undefined && rowUse(rows, 'driver') === 'Kept your answer', 'a picked head is kept');
  assert(fills.shaftModel === 'Example Shaft 6' && rowUse(rows, 'shaft') === '', 'the page finishes the shaft row after matching');
}

console.log('\n[round stats]');
assert(roundStats(full) === null, 'no rounds, no stats block');
{
  const untracked = roundStats({ ...full, signals: { ...noRounds, sampleSize: 8, consistency: 'consistent' } });
  assert(untracked?.heading === 'Your last 8 rounds', 'heading counts the rounds');
  assert(untracked?.stats[0].value === 'Not logged in these rounds', 'rounds without per-hole stats never show 0% fairways');
  assert(untracked?.stats.some((s) => s.value === 'Steady scores') === true, 'consistency still shows');
}
{
  const tracked = roundStats({
    ...full,
    signals: { ...noRounds, sampleSize: 12, trackedRoundCount: 6, avgFairwayPct: 47.6, avgGirPct: 31.2, avgOb: 1.25, avgPutts: 32.04, trend: 'improving' },
  });
  assert(tracked?.heading === 'Your last 12 rounds; 6 with per-hole stats', 'heading says how many had stats');
  const v = Object.fromEntries((tracked?.stats ?? []).map((s) => [s.label, s.value]));
  assert(v['Fairways hit'] === '48%' && v['Greens in regulation'] === '31%', 'percentages rounded');
  assert(v['Out of bounds per round'] === '1.3' && v['Putts per round'] === '32.0', 'per-round values to one decimal');
  assert(v['Handicap trend'] === 'Improving', 'trend shown');
}

console.log('\n[round effect mirrors the engine nudges]');
{
  const base: GrintSignals = { source: 'thegrint', forgivenessHint: 'neutral', consistency: 'consistent', trend: 'stable' };
  const none = roundEffect(base);
  assert(none.length === 1 && none[0].includes("don't change the ranking"), 'neutral stats say they change nothing');
  const all = roundEffect({ ...base, forgivenessHint: 'high', consistency: 'erratic', drivingDifficulty: 'tee-game-weakness' });
  assert(all.length === 3, 'each nudge gets its own line');
  assert(roundEffect({ ...base, forgivenessHint: 'medium' })[0].includes('slightly'), 'medium is described as slight');
}

console.log('\n[draft helpers]');
{
  const a = answered({ hcp: 'low_1to7', zip: '' }, { hcp: '', zip: '90210', speed: '98' });
  assert(a.hcp === 'low_1to7' && a.zip === '90210' && a.speed === '98', 'empty answers never overwrite real ones');
  assert(!draftHas({ zip: '  ' }, 'zip'), 'whitespace is not an answer');

  let s = 'x';
  let b = false as boolean;
  const fields: Record<string, DraftField> = {
    s: field(s, (v) => { s = typeof v === 'function' ? (v as (p: string) => string)(s) : v; }),
    b: field(b, (v) => { b = typeof v === 'function' ? (v as (p: boolean) => boolean)(b) : v; }),
  };
  restoreDraft(fields, JSON.parse('{"s": 5, "b": true, "constructor": "x", "__proto__": {"y": 1}}'));
  assert(s === 'x', 'a value of the wrong type is ignored');
  assert(b === true, 'a value of the right type is restored');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
