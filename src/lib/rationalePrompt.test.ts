/**
 * What the AI explanation is told about the golfer.
 *
 *   npx tsx src/lib/rationalePrompt.test.ts
 */
import { buildRationalePrompt, describeProfile } from './rationalePrompt';
import type { Recommendation, SwingProfile } from './types';

let passed = 0, failed = 0;
const assert = (c: boolean, m: string) => { if (c) passed++; else { failed++; console.error(`  ✗ ${m}`); } };

const profile = (o: Partial<SwingProfile>): SwingProfile => ({
  source: 'manual', clubSpeedMph: 96, dexterity: 'Right Handed', needsDrawBias: false, spinCategory: 'ok', ...o,
});
const answers = { handicap: 'mid_8to14', missTendency: 'Fade / slice', tempo: 'moderate', goal: 'Max distance' };
// What the driver form sends once the exact numbers are filled in.
const numbers = { attackAngleDeg: 2, launchAngleDeg: 12.5, backspinRpm: 2500, ballSpeedMph: 140, landingAngleDeg: 34, apexHeightFt: 80, launchChar: '', spinChar: '' };

console.log('[numbers and answers are both passed on, typed in or from a report]');
for (const source of ['manual', 'pdf'] as const) {
  const text = describeProfile(profile({ source, ...numbers, ...answers }));
  for (const want of ['96 mph', 'Attack angle: 2°', 'Launch angle: 12.5°', 'Backspin: 2500 rpm', 'Ball speed: 140 mph', 'Landing angle: 34°', 'Peak height: 80 ft', 'mid_8to14', 'Fade / slice', 'moderate', 'Max distance']) {
    assert(text.includes(want), `${source}: has "${want}"`);
  }
  assert(!text.includes('not provided'), `${source}: nothing given is called missing`);
}

console.log('[estimates and gaps are labelled]');
{
  const text = describeProfile(profile({ speedDerived: true, attackAngleDesc: 'Slightly up', attackAngleDeg: 2, launchChar: 'High', spinChar: 'Not sure', clubPathDeg: 999 }));
  assert(text.includes('96 mph (estimated, not measured)'), 'a speed worked out from distance is an estimate');
  assert(text.includes('Slightly up') && !text.includes('2°'), 'a described attack angle is not shown as a measured one');
  assert(text.includes('Launch angle: High') && text.includes('Backspin: Not sure'), 'answers stand in for missing numbers');
  assert(text.includes('Handicap: not provided'), 'a missing answer is marked');
  assert(!text.includes('999') && !text.includes('Club path') && !text.includes('Ball speed'), 'numbers we never ask for are left out');
  assert(describeProfile(profile({ attackAngleDeg: 0 })).includes('Attack angle: 0°'), 'zero is a real attack angle');
}

console.log('[the prompt carries it]');
{
  const rec = { topHeads: [], topShafts: [], baseLoft: 10, needsDraw: false, spinCat: 'ok', matrixKey: 'moderate_ok', speedBand: '84to96' } as unknown as Recommendation;
  const { userMessage } = buildRationalePrompt(profile({ ...numbers, ...answers }), rec);
  assert(userMessage.includes('Backspin: 2500 rpm') && userMessage.includes('Handicap: mid_8to14'), 'in the message sent');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
