/**
 * Shaft fit engine tests — runs on fit.golf's real shaft catalogs.
 *   npx tsx src/lib/shaftFitEngine.test.ts
 */
import {
  runShaftFit,
  scoreShaftCandidate,
  compareShafts,
  targetWeightWindow,
  tipTier,
  shaftProfileFromSwing,
  stockShaftOptions,
  type ShaftFitProfile,
} from './shaftFitEngine';
import { listShaftFamilies, listCurrentHeads } from './shaftCatalog';
import { resolveAttackAngle, getDescentTargets, apexCheck } from './fittingEngine';
import { runEngine } from './driverFit';
import headsDb from './heads.json';
import shaftsDb from './shafts.json';
import stockShaftsDb from './stockShafts.json';
import ballsDb from './golfBalls.json';
import type { SwingProfile } from './types';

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

const base = (over: Partial<ShaftFitProfile> = {}): ShaftFitProfile => ({
  clubSpeedMph: 98,
  tempo: 'moderate',
  spinCategory: 'ok',
  ...over,
});

console.log('\n[weight windows shift with speed + tempo]');
{
  const slow = targetWeightWindow(82, 'moderate');
  const fast = targetWeightWindow(112, 'moderate');
  assert(fast.lo > slow.lo && fast.hi > slow.hi, 'faster swings target heavier shafts');
  const aggressive = targetWeightWindow(98, 'aggressive');
  const smooth = targetWeightWindow(98, 'smooth');
  assert(aggressive.lo - smooth.lo === 10, 'aggressive vs smooth shifts the window 10g total');
}

console.log('\n[fit returns brand-diverse, reasoned picks from the catalog]');
{
  const result = runShaftFit(base());
  assert(result.picks.length === 5, `5 picks returned (got ${result.picks.length})`);
  const top3Brands = result.picks.slice(0, 3).map((p) => p.family.brand);
  assert(new Set(top3Brands).size === 3, `top 3 are brand-diverse (got ${top3Brands.join(', ')})`);
  assert(
    result.picks.every((p) => p.reasons.length > 0),
    'every pick carries fitter reasons'
  );
  const catalogSize = listShaftFamilies().reduce((n, f) => n + f.weightClasses.length, 0);
  assert(result.fieldSize === catalogSize, `whole catalog scored (${result.fieldSize} of ${catalogSize})`);
  assert(result.aoa.source === 'assumed', 'no AoA input → assumed prior, surfaced');
  assert(result.dataAsks.includes('attack-angle'), 'asks for AoA data');
}

console.log('\n[high-spin aggressive player gets low-torque, firm-tip shafts]');
{
  const result = runShaftFit(base({ tempo: 'aggressive', spinCategory: 'high', clubSpeedMph: 108 }));
  const top = result.picks[0];
  const tq = top.weightClass.torque;
  assert(tq !== undefined && tq <= 4.0, `top pick torque ≤ 4.0 (got ${tq})`);
  assert(
    result.picks.slice(0, 3).every((p) => (tipTier(p.weightClass) ?? 1) >= 1),
    'no soft-tip shafts in the top 3 for a high-spin player',
    result.picks.slice(0, 3).map((p) => `${p.family.id}:${tipTier(p.weightClass)}`)
  );
}

console.log('\n[smooth slower player gets lighter, higher-launch profiles]');
{
  const result = runShaftFit(base({ tempo: 'smooth', clubSpeedMph: 84, launchGoal: 'higher' }));
  const top = result.picks[0];
  assert(top.weightClass.weightG <= 62, `top pick weight fits 84mph smooth (got ${top.weightClass.weightG}g)`);
}

console.log('\n[current-shaft assessment scores on the same rules]');
{
  const families = listShaftFamilies();
  const ventusBlue = families.find((f) => f.id.includes('ventus-blue'));
  assert(!!ventusBlue, 'Ventus Blue exists in the catalog');
  if (ventusBlue) {
    const result = runShaftFit(
      base({
        currentShaftId: ventusBlue.id,
        currentWeightClass: ventusBlue.weightClasses[0].weightClass,
      })
    );
    assert(result.currentAssessment !== null, 'current assessment returned');
    assert(
      (result.currentAssessment?.fieldRank ?? 0) >= 1,
      `current shaft ranked against the field (rank ${result.currentAssessment?.fieldRank} of ${result.fieldSize})`
    );
  }
}

console.log('\n[tip stiffness reads only an explicit tip]');
{
  const t = (bendProfileDescription: string) =>
    tipTier({ weightClass: '60', weightG: 60, flexOptions: ['S'], bendProfileDescription, sourceId: 't', listing: 'aftermarket' });
  assert(t('Ultralightweight, higher launch and higher spin') === undefined, '"Ultralightweight" is not an ultra-stiff tip');
  assert(t('GD resistance gauge butt to tip: 3 / 2+ / 2 / 2+ / 3+ (firmer butt and tip, softest in the middle)') === 1, 'gauge tip 3+ → mid, not "soft"');
  assert(t('Mid Launch, Low Spin; fills the gap; workable, soft feeling shaft') === undefined, 'a soft feel is not a soft tip');
  assert(t('maker flex-profile chart: butt FIRM, mid FIRM+, tip MED+') === 1, 'tip MED+ → mid');
  assert(t('Bend profile: tip stiff, mid firm, handle ultra-stiff.') === 2, 'tip stiff → stiff, whatever the handle');
  assert(t('Bend profile: tip ultra-stiff, mid stiff, handle firm.') === 3, 'tip ultra-stiff');
  assert(t('bend profile butt FIRM / mid MED / tip SOFT+') === 0, 'tip SOFT+ → soft');
  assert(t('stiff butt, x-stiff midsection, stiff tip') === 2, 'stiff tip');
  assert(t('firm butt and center section with a more active tip for more launch and spin') === 0, 'active tip → soft');
  assert(t('GD resistance gauge butt to tip: 2 / 2 / 2 / 2 / 4.') === 2, 'gauge tip 4 → stiff');
}

console.log('\n[attack angle acts through the spin window, not a tip bonus]');
{
  const families = listShaftFamilies();
  const firmTip = families
    .flatMap((f) => f.weightClasses.map((wc) => ({ f, wc })))
    .find((x) => (tipTier(x.wc) ?? 0) >= 2);
  assert(!!firmTip, 'a firm-tip class exists');
  if (firmTip) {
    const steepScore = scoreShaftCandidate(firmTip.f, firmTip.wc, base({ clubSpeedMph: 100, attackAngleDeg: -4 }));
    const neutralScore = scoreShaftCandidate(firmTip.f, firmTip.wc, base({ clubSpeedMph: 100, attackAngleDeg: 0 }));
    assert(steepScore.score === neutralScore.score, `same spin category, same score at −4° and 0° (${steepScore.score} vs ${neutralScore.score})`);
    // The same measured spin reads high for an up-hitter and in-window for a down-hitter.
    const up = runShaftFit(base({ clubSpeedMph: 100, backspinRpm: 2700, attackAngleDeg: 4 }));
    const down = runShaftFit(base({ clubSpeedMph: 100, backspinRpm: 2700, attackAngleDeg: -3 }));
    assert(up.riskFlags.some((f) => /spin/i.test(f)) && !down.riskFlags.some((f) => /spin is (high|low)/i.test(f)), '2,700 rpm is high at +4°, fine at −3°');
  }
}

console.log('\n[comparator: deltas + predictions consistent with the rules]');
{
  const families = listShaftFamilies();
  // Find two classes with a meaningful weight difference.
  const all = families.flatMap((f) => f.weightClasses.map((wc) => ({ f, wc })));
  const light = all.find((x) => x.wc.weightG <= 55);
  const heavy = all.find((x) => x.wc.weightG >= 72);
  assert(!!light && !!heavy, 'light + heavy classes exist');
  if (light && heavy) {
    const cmp = compareShafts(light.f.id, light.wc.weightClass, heavy.f.id, heavy.wc.weightClass);
    assert(cmp !== null, 'comparison returned');
    assert((cmp?.deltas.weightG ?? 0) > 0, 'weight delta positive going light → heavy');
    assert(
      cmp?.predictions.some((p) => p.includes('heavier')) ?? false,
      'prediction narrates the weight change'
    );
  }
  const bad = compareShafts('nope', '60', 'also-nope', '70');
  assert(bad === null, 'unknown ids return null, not a crash');
}

console.log('\n[measured launch data overrides the questionnaire]');
{
  // A player who SAYS spin is "about right" (ok) but whose MEASURED backspin
  // is 3,400 rpm at 100 mph should be treated as high-spin: the measured
  // number wins, and the spin-rate ask drops.
  const result = runShaftFit(base({ clubSpeedMph: 100, spinCategory: 'ok', backspinRpm: 3400 }));
  assert(
    !result.dataAsks.includes('spin-rate'),
    'measured spin removes the spin-rate ask'
  );
  // Same player without the measurement still gets asked.
  const noMeasure = runShaftFit(base({ clubSpeedMph: 100, spinCategory: 'ok' }));
  assert(noMeasure.dataAsks.includes('spin-rate'), 'no measurement → spin-rate asked');

  // Measured high spin should bias toward firmer-tip / lower-spin shafts vs
  // the same player reporting low spin.
  const high = runShaftFit(base({ clubSpeedMph: 105, spinCategory: 'ok', backspinRpm: 3600, tempo: 'aggressive' }));
  const top = high.picks[0];
  const tq = top.weightClass.torque;
  assert(tq !== undefined && tq <= 4.2, `measured-high-spin top pick is low-torque (got ${tq})`);
  assert((tipTier(top.weightClass) ?? 1) >= 1, 'measured-high-spin top pick is not soft-tip');

  // Measured AoA flows through as 'measured' (no attack-angle ask).
  const withAoa = runShaftFit(base({ attackAngleDeg: -3.1, backspinRpm: 2600 }));
  assert(withAoa.aoa.source === 'measured', 'numeric AoA resolves as measured');
  assert(!withAoa.dataAsks.includes('attack-angle'), 'measured AoA removes the attack-angle ask');
}

console.log('\n[distance vs accuracy priority shifts weight/torque]');
{
  const accuracy = runShaftFit(base({ clubSpeedMph: 100, priority: 'accuracy' }));
  const distance = runShaftFit(base({ clubSpeedMph: 100, priority: 'distance' }));
  // Accuracy should not be lighter than distance at the top pick.
  assert(
    accuracy.picks[0].weightClass.weightG >= distance.picks[0].weightClass.weightG,
    `accuracy top pick is not lighter than distance (${accuracy.picks[0].weightClass.weightG} vs ${distance.picks[0].weightClass.weightG})`
  );
  assert(
    accuracy.riskFlags.some((f) => f.toLowerCase().includes('accuracy priority')),
    'accuracy priority surfaces its framing flag'
  );
  assert(
    distance.riskFlags.some((f) => f.toLowerCase().includes('distance priority')),
    'distance priority surfaces its framing flag'
  );
}

console.log('\n[windy conditions bias toward lower flight]');
{
  const windy = runShaftFit(base({ clubSpeedMph: 100, conditions: 'windy' }));
  assert(
    windy.riskFlags.some((f) => f.toLowerCase().includes('windy')),
    'windy conditions surface a flag'
  );
  // A windy player and a launch-lower-goal player should both favor firmer tips;
  // check the top windy pick is not a soft tip.
  assert((tipTier(windy.picks[0].weightClass) ?? 1) >= 1, 'windy top pick is not soft-tip');
}

console.log('\n[shot-shape risk flags — over-torque vs path/face]');
{
  const twoWayAgg = runShaftFit(base({ shotShape: 'two-way', tempo: 'aggressive' }));
  assert(
    twoWayAgg.riskFlags.some((f) => f.toLowerCase().includes('over-torque')),
    'two-way + aggressive flags an over-torque/too-soft risk'
  );
  const oneWay = runShaftFit(base({ shotShape: 'one-way' }));
  assert(
    oneWay.riskFlags.some((f) => f.toLowerCase().includes('path') || f.toLowerCase().includes('head')),
    'one-way curve is framed as a path/face (head) matter, not a shaft fix'
  );
  // No shot shape → no shot-shape flag.
  const none = runShaftFit(base({}));
  assert(
    !none.riskFlags.some((f) => f.toLowerCase().includes('two-way') || f.toLowerCase().includes('one-way')),
    'absent shot shape produces no shape flag'
  );
}

console.log('\n[driver head + loft is optional context, not required]');
{
  // No head → no headContext, and the fit still works.
  const noHead = runShaftFit(base());
  assert(noHead.headContext === null, 'no head supplied → headContext is null');

  // A real, adjustable head from the catalog surfaces context notes.
  const drivers = listCurrentHeads();
  const adjustable = drivers.find((d) => d.adjustable);
  assert(!!adjustable, 'an adjustable driver head exists in the catalog');
  if (adjustable) {
    const withHead = runShaftFit(base({ currentHeadId: adjustable.id, currentLoftDeg: 10.5 }));
    assert(withHead.headContext !== null, 'head supplied → headContext present');
    assert(
      withHead.headContext!.notes.some((n) => n.toLowerCase().includes('sleeve') || n.toLowerCase().includes('lever')),
      'adjustable head surfaces the free-loft-lever note',
      withHead.headContext!.notes
    );
    // Picks still returned, brand-diverse — context didn't break the fit.
    assert(withHead.picks.length === 5, 'fit still returns 5 picks with head context');
  }

  // Unknown head id is ignored gracefully (no crash, no context).
  const badHead = runShaftFit(base({ currentHeadId: 'not-a-real-head' }));
  assert(badHead.headContext === null, 'unknown head id → headContext null, no crash');
}

console.log('\n[loft is flagged as the cheaper lever when the head is adjustable]');
{
  const drivers = listCurrentHeads();
  const adjustable = drivers.find((d) => d.adjustable);
  if (adjustable) {
    // High loft + high measured launch on an adjustable head → loft lever.
    const tooHigh = runShaftFit(
      base({ clubSpeedMph: 100, currentHeadId: adjustable.id, currentLoftDeg: 11.5, launchAngleDeg: 16 })
    );
    assert(
      tooHigh.headContext?.loftIsLikelyLever === true,
      'high loft + high launch flags loft as the first lever'
    );
    assert(
      tooHigh.headContext!.notes.some((n) => n.toLowerCase().includes('down')),
      'note suggests clicking the sleeve down'
    );
    // Mid loft, no flight complaint → not a loft lever (don't over-cross-link).
    const neutral = runShaftFit(
      base({ clubSpeedMph: 100, currentHeadId: adjustable.id, currentLoftDeg: 9.5 })
    );
    assert(
      neutral.headContext?.loftIsLikelyLever === false,
      'neutral loft + no flight goal does not flag a loft lever'
    );
  }
}

console.log('\n[loft-lever advice says to re-check start line]');
{
  // Most sleeves move the face a little when loft changes; the advice says so
  // without claiming how a particular hosel behaves.
  const head = listCurrentHeads().find((d) => d.adjustable && d.lofts.some((l) => l >= 10.5));
  assert(!!head, 'an adjustable head with a ≥10.5° loft exists');
  if (head) {
    const loft = head.lofts.find((l) => l >= 10.5)!;
    const r = runShaftFit(base({ clubSpeedMph: 100, spinCategory: 'high', currentHeadId: head.id, currentLoftDeg: loft }));
    const leverNote = r.headContext?.notes.find((n) => n.includes('clicking the sleeve down'));
    assert(!!leverNote && leverNote.includes('start line'), 'loft-down advice says to re-check start line', leverNote);
  }
}

console.log('\n[head character tempers the shaft pick]');
{
  const drivers = listCurrentHeads();
  // A higher-flight head + a lower-flight need should let a firm-tip shaft
  // earn the head-side reason; verify the scoring path runs with a head.
  const highHead = drivers.find(
    (d) => d.launchChar === 'high' || d.launchChar === 'mid-high' || d.spinChar === 'high' || d.spinChar === 'mid-high'
  );
  if (highHead) {
    const r = runShaftFit(
      base({ clubSpeedMph: 105, tempo: 'aggressive', spinCategory: 'high', currentHeadId: highHead.id, currentLoftDeg: 10.5 })
    );
    const mentionsHead = r.picks.some((p) => p.reasons.some((reason) => reason.includes(highHead.model)));
    assert(mentionsHead, 'a higher-flight head earns a head-side reason on a firm-tip pick', highHead.model);
  }
}

console.log('\n[catalog: lines grouped, one catalog for both tools]');
{
  const families = listShaftFamilies();
  const gen5 = families.filter((f) => f.model === 'HZRDUS Black Gen 5');
  assert(gen5.length === 1 && gen5[0].weightClasses.length === 3, 'a line with three weights is one shaft with three weight classes');
  assert(families.find((f) => f.model === 'HZRDUS Smoke Black RDX')?.discontinued === true, 'discontinued lines are marked');
  assert(families.some((f) => f.id === 'tpt-golf-lo-power'), 'ids are plain ASCII slugs');
  const ids = families.map((f) => f.id);
  assert(new Set(ids).size === ids.length, 'family ids are unique');
  const weightClasses = families.flatMap((f) => f.weightClasses);
  const aftermarketIds = new Set((shaftsDb.shafts as { id: string }[]).map((x) => x.id));
  assert(
    weightClasses.every((w) => (w.listing === 'aftermarket') === aftermarketIds.has(w.sourceId)),
    'every weight class names the catalog entry its specs come from'
  );
}

const swing = (o: Partial<SwingProfile>): SwingProfile => ({
  source: 'manual', clubSpeedMph: 100, dexterity: 'Right Handed', needsDrawBias: false,
  spinCategory: 'ok', handicap: 'mid_8to14', ...o,
} as SwingProfile);
const fit = (p: SwingProfile) =>
  runEngine(
    p,
    headsDb as unknown as Parameters<typeof runEngine>[1],
    shaftsDb as unknown as Parameters<typeof runEngine>[2],
    stockShaftsDb as unknown as Parameters<typeof runEngine>[3],
    ballsDb as unknown as Parameters<typeof runEngine>[4]
  );

console.log('\n[the driver fit and the shaft tool give the same shaft answer]');
{
  let profiles = 0, same = 0, sameWindow = 0, offered = 0, oneLine = 0;
  for (const clubSpeedMph of [72, 80, 88, 95, 102, 108.2, 115]) {
    for (const spinCategory of ['low', 'ok', 'high'] as const) {
      for (const tempo of ['Smooth', 'Moderate', 'Aggressive / quick transition']) {
        for (const goal of ['Maximum distance', 'More fairways — accuracy first']) {
          const p = swing({ clubSpeedMph, spinCategory, tempo, goal });
          const r = fit(p);
          const tool = runShaftFit(shaftProfileFromSwing(p, r.tempo as ShaftFitProfile['tempo']), 3, { aftermarketOnly: true });
          profiles++;
          if (r.topShafts.map((x) => x.id).join() === tool.picks.map((x) => x.weightClass.sourceId).join() &&
              r.shaftPlaces?.join() === tool.picks.map((x) => x.place).join()) same++;
          const w = targetWeightWindow(clubSpeedMph, r.tempo);
          if (r.speedGuide?.weightMin === w.lo && r.speedGuide?.weightMax === w.hi) sameWindow++;
          const lines = r.topShafts.map((x) => `${x.brand}|${x.line ?? x.id}`);
          if (new Set(lines).size === lines.length) oneLine++;
          offered += r.topHeadsWithStock.filter((h) => h.stockShaft).length;
        }
      }
    }
  }
  assert(same === profiles, `same picks and places as the shaft tool (${same}/${profiles})`);
  assert(sameWindow === profiles, `one weight window for both (${sameWindow}/${profiles})`);
  assert(oneLine === profiles, 'driver fit shows one weight per shaft line');
  assert(offered > 0, 'driver fit offers stock shafts from the rebuilt list');

  const example = fit(swing({ clubSpeedMph: 108.2, spinCategory: 'high', backspinRpm: 3120, attackAngleDeg: -1.4, tempo: 'Moderate' }));
  assert(
    example.speedGuide?.weightMin === 65 && example.speedGuide?.weightMax === 80 && example.speedGuide?.flex === 'X',
    '108.2 mph, moderate: 65–80 g, X'
  );
  const reasons = example.shaftReasons?.[example.topShafts[0]?.id] ?? [];
  assert(reasons.some((x) => /65–80 g window/.test(x)), 'shown shafts carry the rules they met');
}

console.log('\n[driver-fit answers map onto shaft-tool inputs]');
{
  const sp = (o: Partial<SwingProfile>) => shaftProfileFromSwing(swing(o), 'moderate');
  assert(sp({ goal: 'More fairways — accuracy first' }).priority === 'accuracy', 'accuracy first → accuracy priority');
  assert(sp({ goal: 'Maximum distance' }).priority === 'distance', 'maximum distance → distance priority');
  assert(sp({ goal: 'Balance of distance & accuracy' }).priority === 'balanced', 'balance → balanced');
  assert(sp({ launchChar: "Too low — ball doesn't get up" }).launchGoal === 'higher', 'launch too low → higher');
  assert(sp({ launchChar: 'Too high — balloons' }).launchGoal === 'lower', 'launch too high → lower');
  assert(sp({ launchChar: 'About right' }).launchGoal === 'keep', 'about right → keep');
}

console.log('\n[low spin ranks softer tips up, the mirror of high spin]');
{
  type Family = Parameters<typeof scoreShaftCandidate>[0];
  const family: Family = { id: 'test', brand: 'Test', model: 'Shaft', isStock: false, weightClasses: [] };
  const wc = (tipStiffness: string) => ({
    weightClass: '60', weightG: 60, flexOptions: ['S'], tipStiffness, sourceId: 'test', listing: 'aftermarket' as const,
  });
  const score = (spinCategory: 'low' | 'ok' | 'high', tip: string) =>
    scoreShaftCandidate(family, wc(tip), base({ clubSpeedMph: 100, spinCategory })).score;
  assert(score('low', 'soft') > score('low', 'extra-firm'), 'low spin: soft tip above extra-firm');
  assert(score('high', 'extra-firm') > score('high', 'soft'), 'high spin: extra-firm above soft');
  assert(score('ok', 'soft') === score('ok', 'extra-firm'), 'spin in the window: tip stiffness is neutral');
  const low = runShaftFit(base({ clubSpeedMph: 100, backspinRpm: 1400 }));
  assert(low.riskFlags.some((f) => /spin is low/.test(f)), 'measured low spin says so');
}

console.log('\n[stock shafts are scored with the same rules]');
{
  const stock = stockShaftsDb.shafts as unknown as Parameters<typeof stockShaftOptions>[1];
  const options = stockShaftOptions('titleist-gts3', stock, base({ clubSpeedMph: 108, spinCategory: 'high' }));
  assert(options.length > 0, 'a GTS3 has stock options for a fast, high-spin player');
  assert(options.every((o) => o.shaft.compatibleHeads.includes('titleist-gts3')), 'only shafts that ship in the head');
  assert(options.every((o) => o.shaft.flexOptions.includes(o.flex)), 'the offered flex is one the shaft comes in');
  assert(options.every((o, i) => i === 0 || options[i - 1].score >= o.score), 'best first');
}

console.log('\n[descent decides the flight need when spin is in its window]');
{
  type Family = Parameters<typeof scoreShaftCandidate>[0];
  const family: Family = { id: 'test', brand: 'Test', model: 'Shaft', isStock: false, weightClasses: [] };
  const wc = (tipStiffness: string) => ({
    weightClass: '60', weightG: 60, flexOptions: ['S'], tipStiffness, sourceId: 'test', listing: 'aftermarket' as const,
  });
  const d = getDescentTargets(100);
  const score = (tip: string, o: Partial<ShaftFitProfile>) =>
    scoreShaftCandidate(family, wc(tip), base({ clubSpeedMph: 100, ...o }));
  const steep = { spinCategory: 'ok' as const, landingAngleDeg: d.hi + 3 };
  const flat = { spinCategory: 'ok' as const, landingAngleDeg: d.lo - 3 };
  assert(score('extra-firm', steep).score > score('soft', steep).score, 'steep descent: firm tip above soft');
  assert(score('soft', flat).score > score('extra-firm', flat).score, 'flat descent: soft tip above firm');
  assert(score('extra-firm', steep).reasons.some((r) => /descent/.test(r)), 'the reason names the descent');
  const highSpinFlat = { spinCategory: 'high' as const, landingAngleDeg: d.lo - 3 };
  assert(score('extra-firm', highSpinFlat).score > score('soft', highSpinFlat).score, 'spin out of window still rules');
  const inWindow = { spinCategory: 'ok' as const, landingAngleDeg: (d.lo + d.hi) / 2 };
  assert(score('soft', inWindow).score === score('extra-firm', inWindow).score, 'descent in window: tip is neutral');
  const firmGround = { spinCategory: 'ok' as const, landingAngleDeg: d.hi, ground: 'firm' as const };
  assert(score('extra-firm', firmGround).score > score('soft', firmGround).score, 'firm ground: the same descent counts as steep');
  const linksFirm = { spinCategory: 'ok' as const, landingAngleDeg: d.hi, conditions: 'windy' as const };
  const softCold = { spinCategory: 'ok' as const, landingAngleDeg: d.lo, conditions: 'soft-cold' as const };
  assert(score('extra-firm', linksFirm).reasons.some((r) => /descent/.test(r)), 'shaft tool: "windy / links / firm" counts as firm ground');
  assert(score('soft', softCold).reasons.some((r) => /descent/.test(r)), 'shaft tool: "soft / cold" counts as soft ground');
  const flags = runShaftFit(base({ clubSpeedMph: 100, landingAngleDeg: d.hi + 3 })).riskFlags;
  assert(flags.some((f) => /steeper than/.test(f)), 'a steep descent is explained');
}

console.log('\n[apex is a check against its range, never scored]');
{
  const tour = apexCheck(0, 115);
  assert(tour.lo === 92 && tour.hi === 118, `115 mph: 92–118 ft, centred on 105 (got ${tour.lo}–${tour.hi})`);
  const r = apexCheck(0, 108);
  assert(r.lo < tour.lo && r.hi < tour.hi, 'a slower swing gets a lower range');
  assert(apexCheck(r.hi * 1.2, 108).status === 'high', 'well above the range is high');
  assert(apexCheck(r.lo * 0.8, 108).status === 'low', 'well below the range is low');
  assert(apexCheck(r.lo * 0.95, 108).status === 'ok', 'just outside the range is not flagged');
  const p = base({ clubSpeedMph: 108 });
  const sameScore = runShaftFit({ ...p, apexFt: 200 }).picks.map((x) => x.score).join() === runShaftFit(p).picks.map((x) => x.score).join();
  assert(sameScore, 'apex never changes a score');
  assert(runShaftFit({ ...p, apexFt: 200 }).riskFlags.some((f) => /apex/.test(f)), 'a clearly high apex is flagged');
  assert(shaftProfileFromSwing({ ...swing({}), conditions: 'firm', landingAngleDeg: 37, apexHeightFt: 90 }, 'moderate').ground === 'firm', 'the driver fit passes ground firmness and flight shape');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
