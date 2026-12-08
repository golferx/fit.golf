/**
 * Brand-neutral tie handling and the fairness rules it supports.
 *
 *   npx tsx src/lib/ties.test.ts
 */
import { sortByScoreNeutral, competitionRanks, tiedWith, tiedPlaceLabel } from './ties';
import { getEffectiveFlex } from './fittingEngine';
import { runEngine } from './driverFit';
import { scoreShaftCandidate, type ShaftFitProfile } from './shaftFitEngine';
import headsDb from './heads.json';
import shaftsDb from './shafts.json';
import stockShaftsDb from './stockShafts.json';
import ballsDb from './golfBalls.json';
import type { SwingProfile } from './types';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('[ties are ordered by a neutral key, not by input order]');
{
  const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, score: id === 'a' ? 90 : 80 }));
  const fwd = sortByScoreNeutral(items, (x) => x.id, 'golfer-1').map((x) => x.id);
  const rev = sortByScoreNeutral([...items].reverse(), (x) => x.id, 'golfer-1').map((x) => x.id);
  assert(fwd[0] === 'a', 'higher score still comes first');
  assert(fwd.join() === rev.join(), 'reversing the catalog does not change the order');
  const orders = new Set(['golfer-1', 'golfer-2', 'golfer-3', 'golfer-4', 'golfer-5'].map(
    (k) => sortByScoreNeutral(items, (x) => x.id, k).map((x) => x.id).join()
  ));
  assert(orders.size > 1, 'different golfers see ties in different orders (no fixed winner)');
}

console.log('\n[competition ranks and tie lists]');
{
  assert(competitionRanks([84, 82, 80, 80, 80, 77]).join() === '1,2,3=,3=,3=,6', 'ties share a rank');
  const all = [{ id: 'x', score: 80 }, { id: 'y', score: 80 }, { id: 'z', score: 70 }];
  const t = tiedWith([all[0]], all, (i) => i.id);
  assert(JSON.stringify(t) === JSON.stringify({ x: ['y'] }), 'chosen item lists its equals');
  // Display order isn't always score order (brand preference, draw slots):
  // a pick that tied an earlier one shares that pick's place.
  assert(competitionRanks([80, 75, 80]).join() === '1=,2,1=', 'shared place in display order');
  assert(tiedPlaceLabel('1=') === 'Tied for first' && tiedPlaceLabel('2') === null, 'tied place labels');
}

const profile = (o: Partial<SwingProfile>): SwingProfile => ({
  source: 'manual', clubSpeedMph: 100, dexterity: 'Right Handed', needsDrawBias: false,
  spinCategory: 'ok', handicap: 'mid_8to14', ...o,
} as SwingProfile);
const run = (p: SwingProfile, heads = (headsDb as unknown as { heads: unknown[] }).heads) =>
  runEngine(
    p,
    { ...(headsDb as unknown as Parameters<typeof runEngine>[1]), heads: heads as never },
    shaftsDb as unknown as Parameters<typeof runEngine>[2],
    stockShaftsDb as unknown as Parameters<typeof runEngine>[3],
    ballsDb as unknown as Parameters<typeof runEngine>[4]
  );

console.log('\n[engine picks do not depend on catalog order]');
{
  const heads = (headsDb as unknown as { heads: unknown[] }).heads;
  let same = 0;
  const speeds = [88, 95, 102, 108, 115];
  for (const clubSpeedMph of speeds) {
    const p = profile({ clubSpeedMph, spinCategory: 'high' });
    const a = run(p).topHeads.map((h) => h.id).join();
    const b = run(p, [...heads].reverse()).topHeads.map((h) => h.id).join();
    if (a === b) same++;
  }
  assert(same === speeds.length, `top heads identical with the catalog reversed (${same}/${speeds.length})`);
}

console.log('\n[shown picks that tie share a place]');
{
  let checked = 0, shared = 0;
  for (const clubSpeedMph of [80, 90, 100, 110, 120]) {
    for (const [handicap, spinCategory, needsDrawBias] of [
      ['low_0to7', 'low', false], ['mid_8to14', 'ok', false], ['high_15plus', 'high', false],
      ['mid_8to14', 'high', true], ['high_15plus', 'ok', true],
    ] as const) {
      const r = run(profile({ clubSpeedMph, handicap, spinCategory, needsDrawBias }));
      const places = r.headPlaces ?? [];
      assert(places.length === r.topHeads.length, 'one place per shown head');
      r.topHeads.forEach((h, i) => {
        const names = r.topHeads.filter((_, j) => j !== i).map((o) => `${o.brand} ${o.model}`);
        const tiedShown = (r.headTies?.[h.id] ?? []).some((n) => names.includes(n));
        checked++;
        if (tiedShown) shared++;
        if (tiedShown !== places[i].endsWith('=')) assert(false, `place ${places[i]} matches tie for ${h.id}`);
      });
    }
  }
  assert(checked > 0 && shared > 0, `shared places shown when shown heads tie (${shared}/${checked})`);
}

console.log('\n[no brand is guaranteed a tour-ball slot]');
{
  // Before: a Titleist Pro V1 or V1x was forced into the top two tour balls at
  // 85+ mph regardless of score. Now the top two are simply the best scores.
  let withoutProV1 = 0;
  for (const clubSpeedMph of [86, 92, 98, 104, 110, 116]) {
    for (const spinCategory of ['low', 'ok', 'high'] as const) {
      const ids = run(profile({ clubSpeedMph, spinCategory })).tourBalls.map((b) => b.id);
      if (!ids.includes('prov1') && !ids.includes('prov1x')) withoutProV1++;
    }
  }
  assert(withoutProV1 > 0, `some profiles now get tour balls without a Pro V1 (${withoutProV1} of 18)`);
}

console.log('\n[shaft flex is matched exactly]');
{
  // Before: "Senior" counted as an S or R match (substring test) and "TX" as
  // an X match. Now each option maps to one exact code.
  type Family = Parameters<typeof scoreShaftCandidate>[0];
  const family: Family = {
    id: 'test-shaft', brand: 'Test', model: 'Shaft', isStock: false, weightClasses: [],
  };
  const withFlex = (flexOptions: string[]) => ({ weightClass: '60', weightG: 60, flexOptions, sourceId: 'test', listing: 'aftermarket' as const });
  const speedFor = (want: string) => [70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120]
    .find((mph) => getEffectiveFlex(mph, 'moderate') === want);
  const score = (mph: number, opts: string[]) =>
    scoreShaftCandidate(family, withFlex(opts), { clubSpeedMph: mph, tempo: 'moderate', spinCategory: 'ok' } as ShaftFitProfile);

  const stiff = speedFor('Stiff');
  const xstiff = speedFor('X-Stiff');
  assert(stiff !== undefined && xstiff !== undefined, 'found Stiff and X-Stiff speeds');
  if (stiff !== undefined && xstiff !== undefined) {
    const exact = score(stiff, ['S']);
    const senior = score(stiff, ['Senior']);
    const firmer = score(stiff, ['X']);
    const softer = score(stiff, ['R']);
    assert(!exact.reasons.some((r) => /^No /.test(r)), 'S option is an exact match for a Stiff golfer');
    assert(senior.reasons.some((r) => /flex compromise/.test(r)), '"Senior" no longer passes as Stiff');
    assert(firmer.reasons.some((r) => /one step firmer/.test(r)), 'X is offered as one step firmer, and says so');
    assert(softer.reasons.some((r) => /one step softer/.test(r)), 'R is offered as one step softer, and says so');
    assert(exact.score - firmer.score === 10 && exact.score - softer.score === 10 && exact.score - senior.score === 48, 'exact +18, one step either side +8, miss -30');
    const tx = score(xstiff, ['TX']);
    assert(tx.reasons.some((r) => /one step firmer/.test(r)), '"TX" is not treated as X');
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
