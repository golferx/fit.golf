/**
 * Learning-loop core tests. Pure — no KV. Verifies that accumulated
 * fittings shift the optimal-spin/launch window in the right direction, gently
 * at first and fully once enough real data has landed.
 *
 *   npx tsx src/lib/fittingObservations.test.ts
 */
import {
  aggregateLearning,
  isCommercialUseEligible,
  COMMERCIAL_USE_CUTOFF,
  MAX_LEARNED_SPIN_OFFSET,
  MAX_LEARNED_LAUNCH_OFFSET,
  type FittingObservation,
  type ObservedHead,
} from './fittingObservations';
import { getDescentTargets } from './fittingEngine';
import { optimalSpin, optimalLaunch, type MeasuredShot } from './measuredFit';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

const shot = (o: Partial<MeasuredShot>): MeasuredShot => ({
  clubSpeed: 100, ballSpeed: 150, smash: 1.5, carry: 250, total: 255, spin: 2600, launchAngle: 12.6, attackAngle: 0, ...o,
});
const head = (tag: string, o: Partial<MeasuredShot>, extra: Partial<ObservedHead> = {}): ObservedHead => ({
  tag, n: 8, avg: shot(o), ...extra,
});

/** A fitting whose WINNER (higher total/ballSpeed) spins `winnerSpin` at
 *  `ballSpeed`, launch `winnerLaunch`; a lower-efficiency loser alongside. */
let _fitN = 0;
function fitting(winnerSpin: number, winnerLaunch: number, ballSpeed = 150): FittingObservation {
  // Unique tags per call so distinct fittings aren't collapsed by the dedupe
  // step (which drops byte-identical duplicates — see the dedupe test below).
  const id = _fitN++;
  return {
    seq: 0,
    at: '2026-01-01T00:00:00.000Z',
    source: 'owner',
    heads: [
      head(`winner-${id}`, { ballSpeed, total: 262, spin: winnerSpin, launchAngle: winnerLaunch }),
      head(`loser-${id}`, { ballSpeed, total: 250, spin: winnerSpin - 300, launchAngle: winnerLaunch - 1 }),
    ],
  };
}

console.log('[aggregateLearning: direction + confidence ramp]');
{
  // Winners consistently spin 200 rpm ABOVE the base model (2600 at a level
  // attack angle) and launch 0.2° above (12.6 at 150 mph ball) → offsets
  // should recover +200 / +0.2.
  const many = Array.from({ length: 20 }, () => fitting(2800, 12.8));
  const p = aggregateLearning(many);
  assert(p.nOptima === 20, `all 20 fittings usable (got ${p.nOptima})`);
  assert(p.spinOffset === 200, `spin offset recovers +200 (got ${p.spinOffset})`);
  assert(Math.abs(p.launchOffset - 0.2) < 0.001, `launch offset recovers +0.2 (got ${p.launchOffset})`);
  assert(p.confidence === 1, `confidence maxes at 20 obs (got ${p.confidence})`);

  // At full confidence the window shifts the full offset.
  assert(optimalSpin(150, 0, p).mid === 2800, `optimalSpin shifts to 2800 (got ${optimalSpin(150, 0, p).mid})`);
  assert(optimalLaunch(150, 0, p).mid === 12.8, `optimalLaunch shifts to 12.8 (got ${optimalLaunch(150, 0, p).mid})`);
}

console.log('[early data barely moves the window]');
{
  const few = Array.from({ length: 5 }, () => fitting(2800, 12.8));
  const p = aggregateLearning(few);
  assert(p.confidence === 0.25, `5/20 → confidence 0.25 (got ${p.confidence})`);
  // 2600 + 200 * 0.25 = 2650 — a gentle nudge, not a jump.
  assert(optimalSpin(150, 0, p).mid === 2650, `gentle shift to 2650 (got ${optimalSpin(150, 0, p).mid})`);
}

console.log('[source weighting: PDF fittings count less toward the priors]');
{
  // 5 identical driver fittings (winner spins +200 vs model). As user-link they
  // reach 25% confidence (5/20); as user-pdf (weight 0.4) only 10% (2/20).
  const asLink = Array.from({ length: 5 }, () => ({ ...fitting(2800, 12.8), source: 'user-link' as const }));
  const asPdf = Array.from({ length: 5 }, () => ({ ...fitting(2800, 12.8), source: 'user-pdf' as const }));
  const pl = aggregateLearning(asLink);
  const pp = aggregateLearning(asPdf);
  assert(pl.confidence === 0.25, `5 link fittings → 25% conf (got ${pl.confidence})`);
  assert(pp.confidence === 0.1, `5 pdf fittings → 10% conf, down-weighted (got ${pp.confidence})`);
  assert(pl.spinOffset === 200 && pp.spinOffset === 200, 'the learned offset itself is unchanged (same residual)');
  assert(pp.nOptima === 5, 'raw count still reflects all 5 pdf fittings');

  // Mixed: a reliable link fitting and a noisy PDF one pull toward the link.
  // (Residuals kept under the ±300 rpm cap so the weighting is what's tested.)
  const mixed = [
    { ...fitting(2700, 12.8), source: 'user-link' as const }, // +100 residual
    { ...fitting(2950, 12.8), source: 'user-pdf' as const },  // +350 residual, down-weighted
  ];
  const pm = aggregateLearning(mixed);
  // weighted mean = (100*1 + 350*0.4) / 1.4 = 171.4..  (unweighted would be 225)
  assert(pm.spinOffset === 171, `PDF residual is down-weighted in the mean (got ${pm.spinOffset}, unweighted would be 225)`);
}

console.log('[club-class routing: a wood/hybrid fitting must NOT move the driver priors]');
{
  // An invented gap fitting (like approachFitting.test.ts): no drivers hit.
  // Woods legitimately spin more than a driver, so these must contribute ZERO
  // driver data points.
  const woodFitting: FittingObservation = {
    seq: 0, at: '2026-01-01T00:00:00.000Z', source: 'user-link',
    heads: [
      head('wood C', { ballSpeed: 130.5, total: 219.0, spin: 3250, launchAngle: 14.6, attackAngle: 0.3 }, { clubClass: 'fairway-wood' }),
      head('wood B', { ballSpeed: 128.5, total: 215.0, spin: 3400, launchAngle: 14.9, attackAngle: 0.2 }, { clubClass: 'fairway-wood' }),
      head('hybrid A', { ballSpeed: 127.5, total: 214.5, spin: 3650, launchAngle: 14.7, attackAngle: 0.1 }, { clubClass: 'hybrid' }),
      head('7-iron', { ballSpeed: 108.0, total: 165.0, spin: 6400, launchAngle: 18.9, attackAngle: -2.8 }, { clubClass: 'iron' }),
    ],
  };
  const p = aggregateLearning([woodFitting]);
  assert(p.nOptima === 0, `wood/hybrid fitting yields 0 driver data points (got ${p.nOptima})`);
  assert(p.spinOffset === 0 && p.launchOffset === 0, 'driver priors untouched by a wood fitting');
  assert(p.confidence === 0, 'no driver confidence gained');
  assert(p.nObservations === 1, 'but the fitting IS recorded (nObservations=1)');
  assert(p.byClubClass['fairway-wood'] === 2 && p.byClubClass.hybrid === 1 && p.byClubClass.iron === 1,
    `per-class counts recorded (got ${JSON.stringify(p.byClubClass)})`);

  // Mixed bag: only the driver heads may feed the driver model.
  const mixed: FittingObservation = {
    seq: 0, at: '2026-01-01T00:00:00.000Z', source: 'owner',
    heads: [
      head('drv A', { spin: 2700, launchAngle: 15 }, { clubClass: 'driver' }),
      head('drv B', { total: 250, spin: 2600, launchAngle: 14.8 }, { clubClass: 'driver' }),
      head('7 wood', { total: 999, spin: 3800, launchAngle: 16 }, { clubClass: 'fairway-wood' }), // would "win" on total
    ],
  };
  const pm = aggregateLearning([mixed]);
  assert(pm.nOptima === 1, 'mixed bag still yields exactly 1 driver data point');
  // The 7-wood had the best total but must not have been chosen as the winner.
  assert(Math.abs(pm.spinOffset) < 800, `winner came from the driver heads, not the wood (offset ${pm.spinOffset})`);
}

console.log('[legacy observations without a class stay driver-eligible]');
{
  const legacy = Array.from({ length: 3 }, () => fitting(2800, 12.8)); // no clubClass set
  const p = aggregateLearning(legacy);
  assert(p.nOptima === 3, `legacy (unclassed) heads still learned (got ${p.nOptima})`);
  assert(p.byClubClass.unknown === 6, `unclassed heads counted as unknown (got ${p.byClubClass.unknown})`);
}

console.log('[guards: no data, single-head fittings ignored]');
{
  const empty = aggregateLearning([]);
  assert(empty.nOptima === 0 && empty.spinOffset === 0 && empty.confidence === 0, 'empty log → zeroed priors');
  assert(optimalSpin(150, 0, empty).mid === 2600, 'zeroed priors leave base model unchanged');

  const singleHead: FittingObservation = {
    seq: 0, at: '2026-01-01T00:00:00.000Z', source: 'user-link',
    heads: [head('only-one', { spin: 3000 })],
  };
  const p = aggregateLearning([singleHead, ...Array.from({ length: 3 }, () => fitting(2800, 12.8))]);
  assert(p.nOptima === 3, `single-head fitting ignored — only 3 usable (got ${p.nOptima})`);
}

console.log('[dedupe: byte-identical duplicate observations count once]');
{
  const one = fitting(2800, 12.8);
  const dup = JSON.parse(JSON.stringify(one)) as FittingObservation; // same heads/numbers
  assert(aggregateLearning([one, dup]).nOptima === 1, 'identical duplicate deduped to one');
  assert(aggregateLearning([one, dup, fitting(2800, 12.8)]).nOptima === 2, 'a distinct third fitting still counts');
}

console.log('[per-class + selection + length + speed-band segmentation]');
{
  // Invented two-driver fitting: the chosen head is a shorter build (44.5")
  // that spins 115 rpm less than the standard-length (45.5") head it beat.
  const drv: FittingObservation = {
    seq: 0, at: '2026-01-01T00:00:00.000Z', source: 'owner',
    heads: [
      head('short drv', { clubSpeed: 90, ballSpeed: 132, total: 233, spin: 2905, launchAngle: 13.8 },
        { clubClass: 'driver', chosen: true, lengthIn: 44.5, sd: { spin: 210, carry: 7 } }),
      head('long drv', { clubSpeed: 91, ballSpeed: 131, total: 226, spin: 3020, launchAngle: 13.5 },
        { clubClass: 'driver', lengthIn: 45.5, sd: { spin: 540, carry: 12 } }),
    ],
  };
  const p = aggregateLearning([drv]);
  assert(!!p.byClass.driver, 'byClass.driver present');
  assert(p.bySpeedBand['84to96'] !== undefined, `driver segmented by speed band (got ${JSON.stringify(Object.keys(p.bySpeedBand))})`);
  assert(p.selection.n === 1, 'selection recorded');
  assert(p.selection.spinVsField === -115, `selection spinVsField = chosen − field (got ${p.selection.spinVsField})`);
  assert(p.selection.lengthVsFieldIn === -1, `chosen was 1" shorter than the field (got ${p.selection.lengthVsFieldIn})`);
  assert(p.lengthConsistency.byBucket.short?.spinSd === 210, `short-build dispersion captured (got ${JSON.stringify(p.lengthConsistency.byBucket)})`);
  assert(p.lengthConsistency.byBucket.standard?.spinSd === 540, 'standard-length dispersion captured');

  const iron: FittingObservation = {
    seq: 0, at: '2026-01-01T00:00:00.000Z', source: 'owner',
    heads: [
      head('iron A', { ballSpeed: 110, carry: 172, total: 175, spin: 6000, launchAngle: 17 }, { clubClass: 'iron' }),
      head('iron B', { ballSpeed: 108, carry: 168, total: 171, spin: 6500, launchAngle: 18 }, { clubClass: 'iron' }),
    ],
  };
  const pi = aggregateLearning([iron]);
  assert(!!pi.byClass.iron && pi.byClass.iron!.n === 1, `iron class learned separately (got ${JSON.stringify(pi.byClass.iron)})`);
  assert(!pi.byClass.driver, 'iron-only fitting yields no driver priors');
}

console.log('\n[commercial-use cutoff]');
{
  assert(!isCommercialUseEligible({ at: '2026-08-31T23:59:59Z' }), 'received before September 1 → internal only');
  assert(!isCommercialUseEligible({ at: '2026-09-01T20:29:59Z' }), 'Sep 1 before the terms went live → internal only');
  assert(isCommercialUseEligible({ at: COMMERCIAL_USE_CUTOFF }), 'at the cutoff → eligible');
  assert(isCommercialUseEligible({ at: '2026-09-17T00:00:00.000Z' }), 'after the cutoff → eligible');
  assert(!isCommercialUseEligible({ at: 'not a date' }), 'unparseable timestamp → not eligible');
}

console.log('\n[learned offsets are capped, however extreme the data]');
{
  // 40 fittings whose winners sit 2,000 rpm and 6° away from the base model:
  // far past any real correction. The window may move, but only so far.
  const extreme = Array.from({ length: 40 }, () => fitting(optimalSpin(150, 0).mid + 2000, optimalLaunch(150, 0).mid + 6));
  const p = aggregateLearning(extreme);
  assert(Math.abs(p.spinOffset) <= MAX_LEARNED_SPIN_OFFSET, `spin offset capped at ±${MAX_LEARNED_SPIN_OFFSET} (got ${p.spinOffset})`);
  assert(Math.abs(p.launchOffset) <= MAX_LEARNED_LAUNCH_OFFSET, `launch offset capped at ±${MAX_LEARNED_LAUNCH_OFFSET} (got ${p.launchOffset})`);
  assert(p.spinOffset > 0 && p.launchOffset > 0, 'capped offsets still point the way the data does');
}

console.log('\n[aggregateLearning: driver descent offset]');
{
  const w = getDescentTargets(100); // shot() is 100 mph club speed
  const mid = (w.lo + w.hi) / 2;
  let k = 0;
  const withDescent = (winnerDescent: number): FittingObservation => {
    const id = k++;
    return {
      seq: 0, at: '2026-01-01T00:00:00.000Z', source: 'owner',
      heads: [
        head(`dw-${id}`, { total: 262, landingAngleDeg: winnerDescent }),
        head(`dl-${id}`, { total: 250, landingAngleDeg: winnerDescent + 3 }),
      ],
    };
  };
  const p = aggregateLearning(Array.from({ length: 20 }, () => withDescent(mid - 1.5)));
  assert(Math.abs((p.byClass?.driver?.descentOffset ?? 0) + 1.5) < 0.001, `winners landing 1.5° flatter → offset −1.5 (got ${p.byClass?.driver?.descentOffset})`);
  assert(p.byClass?.driver?.descentConfidence === 1, 'descent confidence counts only fittings that had a descent');
  const none = aggregateLearning(Array.from({ length: 5 }, () => fitting(2600, 12.6)));
  assert(none.byClass?.driver?.descentOffset === 0 && none.byClass?.driver?.descentConfidence === 0, 'no descent in the log → no descent shift');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
