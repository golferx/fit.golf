/**
 * Tests for the top-of-bag carry & gapping model.
 *   npx tsx src/lib/bagGapping.test.ts
 *
 * These assert RELATIONSHIPS (monotonicity, ordering, round-trip, gap math)
 * rather than exact magic numbers, so tuning the constants won't break them.
 */
import {
  estimateDriverCarry,
  estimateClubCarry,
  loftForTargetCarry,
  recommendNextLoft,
  computeBagGaps,
  effectiveGapSpeed,
  isPlausibleCarry,
  assessGap,
  maxGapWithFillers,
  IDEAL_GAP_YDS,
} from './bagGapping';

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

console.log('\n[driver carry scales with speed + clamps]');
assert(estimateDriverCarry(110) > estimateDriverCarry(90), 'faster swing → more carry');
assert(estimateDriverCarry(0) >= 90, 'absurd-low speed clamps to a floor');
assert(estimateDriverCarry(300) <= 330, 'absurd-high speed clamps to a ceiling');

console.log('\n[club carry: monotonic in loft, ordered across families]');
{
  const speed = 100;
  assert(
    estimateClubCarry(speed, 15, 'wood') > estimateClubCarry(speed, 18, 'wood'),
    'more loft → less carry (woods)'
  );
  // At the SAME loft: wood carries more than hybrid, hybrid more than iron.
  const w = estimateClubCarry(speed, 21, 'wood');
  const h = estimateClubCarry(speed, 21, 'hybrid');
  const i = estimateClubCarry(speed, 21, 'iron');
  assert(w > h && h > i, `same loft: wood > hybrid > iron (got ${w} > ${h} > ${i})`);
  // Carry scales with speed.
  assert(
    estimateClubCarry(108, 18, 'wood') > estimateClubCarry(92, 18, 'wood'),
    'faster player carries the same club farther'
  );
}

console.log('\n[loftForTargetCarry inverts estimateClubCarry]');
{
  const speed = 98;
  for (const family of ['wood', 'hybrid', 'iron'] as const) {
    const loft = 19;
    const carry = estimateClubCarry(speed, loft, family);
    const recoveredLoft = loftForTargetCarry(speed, carry, family);
    assert(
      Math.abs(recoveredLoft - loft) <= 0.5,
      `round-trip loft↔carry within 0.5° (${family}: ${loft}° → ${carry}y → ${recoveredLoft}°)`
    );
  }
}

console.log('\n[recommendNextLoft fills ~the target gap]');
{
  const speed = 100;
  const driverCarry = estimateDriverCarry(speed);
  // A wood that sits one gap below the driver.
  const next = recommendNextLoft(speed, driverCarry, 'wood');
  assert(next.loftDeg > 10.5, `recommended fairway loft is above driver loft (got ${next.loftDeg})`);
  assert(
    Math.abs(driverCarry - next.carry - IDEAL_GAP_YDS) <= 3,
    `carry sits ~${IDEAL_GAP_YDS}y below the driver (got gap ${driverCarry - next.carry})`
  );
}

console.log('\n[computeBagGaps: positive, descending gaps]');
{
  const slots = [
    { slot: 'Driver', family: 'wood' as const, loftDeg: 10.5, isDriver: true },
    { slot: 'Strong 3-wood', family: 'wood' as const, loftDeg: 13.5 },
    { slot: '5-wood', family: 'wood' as const, loftDeg: 18 },
    { slot: 'Hybrid', family: 'hybrid' as const, loftDeg: 22 },
    { slot: '4-iron spot', family: 'iron' as const, loftDeg: 23 },
  ];
  const res = computeBagGaps(100, slots);
  assert(res[0].gapBelowPrev === null, 'driver has no gap above it');
  assert(
    res.slice(1).every((r) => (r.gapBelowPrev ?? 0) > 0),
    'every club carries less than the one above it',
    res.map((r) => `${r.slot}:${r.carry}`)
  );
  // Carries strictly descending down the bag.
  const carries = res.map((r) => r.carry);
  assert(
    carries.every((c, idx) => idx === 0 || c < carries[idx - 1]),
    `carries descend down the bag (got ${carries.join(', ')})`
  );
}

console.log('\n[effectiveGapSpeed: known driver carry recalibrates the model]');
{
  // A 100 mph player who actually carries it 250 (efficient striker) should
  // gap like a faster player; one who carries 210 like a slower one.
  const eff250 = effectiveGapSpeed(100, { driverCarryYds: 250 });
  const eff210 = effectiveGapSpeed(100, { driverCarryYds: 210 });
  assert(eff250 > 100, `250y carry raises the gap speed (got ${eff250.toFixed(1)})`);
  assert(eff210 < 100, `210y carry lowers the gap speed (got ${eff210.toFixed(1)})`);
  // Round-trip: the effective speed reproduces the reported carry.
  assert(
    Math.abs(estimateDriverCarry(eff250) - 250) <= 1,
    `effective speed round-trips to the reported carry (got ${estimateDriverCarry(eff250)})`
  );
  // No known carry (or implausible) → unchanged.
  assert(effectiveGapSpeed(100) === 100, 'no known carries → speed unchanged');
  assert(effectiveGapSpeed(100, {}) === 100, 'empty known carries → speed unchanged');
  assert(
    effectiveGapSpeed(100, { driverCarryYds: 50 }) === 100,
    'implausibly short carry is ignored'
  );
  assert(
    effectiveGapSpeed(100, { driverCarryYds: 500 }) === 100,
    'implausibly long carry is ignored'
  );
}

console.log('\n[isPlausibleCarry: window boundaries]');
{
  assert(isPlausibleCarry(80) && isPlausibleCarry(360), 'window endpoints are plausible');
  assert(!isPlausibleCarry(79) && !isPlausibleCarry(361), 'outside the window is rejected');
  assert(!isPlausibleCarry(undefined), 'undefined is rejected');
}

console.log('\n[assessGap: position-aware bands]');
{
  // The same 22-yd gap reads differently by position: normal below the
  // driver, borderline mid-bag, a real hole feeding the irons.
  assert(assessGap(22, 'driver-to-top') === 'good', '22y below driver is normal');
  assert(assessGap(22, 'mid-bag') === 'warn', '22y mid-bag is borderline');
  assert(assessGap(22, 'into-irons') === 'wide', '22y into the irons is a hole');

  // Mini-driver case: ~7y below the driver is designed-in, not redundancy.
  assert(assessGap(7, 'driver-to-top') === 'good', 'mini-driver 7y gap reads as good');
  assert(assessGap(7, 'mid-bag') === 'tight', '7y mid-bag is tight');
  assert(assessGap(4, 'mid-bag') === 'overlap', '4y mid-bag is an overlap');
  assert(assessGap(13, 'mid-bag') === 'good', 'the ideal 13y step is good everywhere mid-bag');
  assert(assessGap(13, 'into-irons') === 'good', '13y into the irons is good');
  assert(assessGap(35, 'driver-to-top') === 'wide', '35y below the driver is wide even there');
}

console.log('\n[maxGapWithFillers: even-split math]');
{
  assert(maxGapWithFillers(57, 1) === 28.5, '57y span / 1 filler → 28.5y gaps');
  assert(maxGapWithFillers(57, 2) === 19, '57y span / 2 fillers → 19y gaps');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
