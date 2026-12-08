/**
 * "What would change the answer" reads the engine's rules.
 *   npx tsx src/lib/whatWouldChange.test.ts
 */
import { whatWouldChange } from './whatWouldChange';
import type { SwingProfile } from './types';

let passed = 0, failed = 0;
const assert = (c: unknown, m: string) => { if (c) passed++; else { failed++; console.error(`  ✗ ${m}`); } };
const p = (o: Partial<SwingProfile>): SwingProfile => ({ source: 'manual', clubSpeedMph: 100, dexterity: 'Right Handed', needsDrawBias: false, spinCategory: 'ok', ...o } as SwingProfile);

console.log('[the example golfer: 108.2 mph, high spin, moderate, steep descent, attack angle assumed]');
{
  const out = whatWouldChange(p({ clubSpeedMph: 108.2, tempo: 'Moderate', landingAngleDeg: 39.2 }), { spinCat: 'high', needsDraw: false });
  assert(out[0] === 'Spin at or under 2,970 rpm. Spin stops pushing the order toward low-spin heads and firm-tip shafts.', `spin first (got ${out[0]})`);
  assert(out.some((x) => x === 'A measured attack angle. −0.9° is assumed; at +1.1° the window would be launch 11.3–14.3° and spin 2,210–2,810 rpm.'), 'attack angle');
  assert(out.some((x) => x === 'Club speed under 105 mph. The shaft window drops to 60–72 g, and flex to Stiff.'), 'band edge below');
  assert(out.some((x) => x === 'An aggressive transition. The shaft window moves up 5 g to 70–85 g.'), 'tempo');
  assert(out.some((x) => x === 'A slice. Draw-biased heads gain points.'), 'slice');
  assert(out.some((x) => /39\.2° descent.*less loft and firmer tips/.test(x)), 'descent waits behind spin');
}
console.log('[measured attack angle: the window moves with it]');
{
  const out = whatWouldChange(p({ clubSpeedMph: 100, attackAngleDeg: 3 }), { spinCat: 'ok', needsDraw: false, aoa: { degUsed: 3, source: 'measured' } });
  assert(out.some((x) => /^An attack angle 2° more upward \(\+5°\)\. The window moves to launch/.test(x)), 'measured: +2° line');
}
console.log('[mid-band, aggressive, slicer: no spin line]');
{
  const out = whatWouldChange(p({ clubSpeedMph: 90, tempo: 'Aggressive' }), { spinCat: 'ok', needsDraw: true });
  assert(!out.some((x) => /^Spin/.test(x)), 'spin in window: no spin line');
  assert(out.some((x) => x === 'Club speed of 95 mph or more. The shaft window moves up to 65–77 g, and flex to Stiff.'), 'band edge above, aggressive window');
  assert(out.some((x) => x === 'A moderate transition. The shaft window moves down 5 g to 55–65 g.'), 'aggressive → moderate');
  assert(out.some((x) => /Straighter drives/.test(x)), 'slicer');
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
