/**
 * The driver fit: heads and loft (fittingEngine.ts), shafts (shaftFitEngine.ts,
 * the shaft tool's engine and catalog) and balls, put together into one
 * recommendation.
 *
 * Server-side only: the shaft engine reads the shaft catalog, which stays out
 * of the browser bundle (client components import fittingEngine.ts).
 */
import type { SwingProfile, HeadEntry, ShaftEntry, StockShaftEntry, HeadWithStock, GolfBallEntry, Recommendation, GrintSignals } from './types';
import {
  getSpeedBand,
  getEffectiveFlex,
  availableLoftsForHand,
  nearestLoft,
  deriveTempo,
  scoreHeads,
  selectConsistentHeads,
  resolveAttackAngle,
  calculateOptimalLoft,
  missingDataAsks,
  scoreBalls,
  targetWeightWindow,
} from './fittingEngine';
import { runShaftFit, shaftProfileFromSwing, stockShaftOptions, flexLetter } from './shaftFitEngine';
import { sortByScoreNeutral, tiedWith, competitionRanks } from './ties';

export function runEngine(
  profile: SwingProfile,
  headsDb: { heads: HeadEntry[]; matrixLookup: Record<string, string[]>; handicapFamilyGuide: Record<string, string[]> },
  /** The aftermarket catalog (shafts.json): the upgrade picks are returned as its entries. */
  shaftsDb: { shafts: ShaftEntry[] },
  stockShaftsDb?: { shafts: StockShaftEntry[] },
  ballsDb?: { balls: GolfBallEntry[] },
  grintSignals?: GrintSignals,
  /** Bounded crowd prior (headId → nudge) from computeCrowdPrior. */
  crowdPrior?: Record<string, number>,
  /** Learned spin/launch window shift for the player's speed band (offset ×
   *  confidence) from the fitting-observation log — nudges the loft targets. */
  learned?: { spinShift?: number; launchShift?: number; descentShift?: number }
): Recommendation {
  const speed = profile.clubSpeedMph;
  const speedBand = getSpeedBand(speed);
  const needsDraw = profile.needsDrawBias;
  const spinCat = profile.spinCategory;
  const hcp = profile.handicap ?? 'mid_8to14';
  const tempo = deriveTempo(profile);
  const matrixKey = `${tempo}_${spinCat}`;
  // Tempo-adjusted flex for band-edge players (aggressive → bump stiffer,
  // smooth → drop softer). The shaft engine uses the same flex for stock and
  // aftermarket shafts, so the two always agree.
  const effectiveFlexCode = flexLetter(getEffectiveFlex(speed, tempo));
  // Shafts are scored by the shaft tool's engine (shaftFitEngine.ts) from the
  // same answers, so this page and the shaft tool give the same shaft answer.
  const shaftProfile = shaftProfileFromSwing(profile, tempo);

  // Head family selection
  const headFamilies = headsDb.matrixLookup[matrixKey] ?? headsDb.matrixLookup['moderate_ok'];
  const hcpFamilies = headsDb.handicapFamilyGuide[hcp] ?? headsDb.handicapFamilyGuide['mid_8to14'];
  const rankedFamilies = headFamilies.filter((f) => hcpFamilies.includes(f));
  // When the player needs draw bias, force draw-bias into the allFamilies
  // list so draw-bias heads receive family points. Without this, a low-
  // handicap fast slicer could get only ['low-spin-control','versatile-distance']
  // in their family list, leaving draw-bias heads with 0 family points.
  const needsDrawFamily = needsDraw ? ['draw-bias'] : [];
  const allFamilies = [...new Set([...needsDrawFamily, ...rankedFamilies, ...headFamilies, ...hcpFamilies])];

  // Ties are ordered by a neutral, profile-seeded key (src/lib/ties.ts), never
  // by where a product sits in the catalog file.
  const tieKey = `${speedBand}|${hcp}|${profile.missTendency ?? ''}|${Math.round(speed)}`;
  const scoredHeads = sortByScoreNeutral(
    scoreHeads(headsDb.heads, profile, allFamilies, grintSignals, crowdPrior),
    (x) => x.head.id,
    tieKey
  );
  const topHeads = selectConsistentHeads(scoredHeads, needsDraw, profile.brandPreference);
  const headName = (id: string) => {
    const h = headsDb.heads.find((x) => x.id === id);
    return h ? `${h.brand} ${h.model}` : id;
  };
  const headTiesById = tiedWith(
    scoredHeads.filter((x) => topHeads.some((t) => t.id === x.head.id)),
    scoredHeads,
    (x) => x.head.id
  );
  const headTies = Object.fromEntries(
    Object.entries(headTiesById).map(([id, others]) => [id, others.map(headName)])
  );
  // Shown picks that scored the same share a place ("1=", "1=").
  const headPlaces = competitionRanks(
    topHeads.map((h) => scoredHeads.find((x) => x.head.id === h.id)?.score ?? Number.NaN)
  );

  // Pair each head with its best stock shaft + alternates (top 3)
  const allStockShafts = stockShaftsDb?.shafts ?? [];
  const topHeadsWithStock: HeadWithStock[] = topHeads.map((head) => {
    const options = stockShaftOptions(head.id, allStockShafts, shaftProfile, 3);
    const primary = options[0];
    return {
      head,
      stockShaft: primary?.shaft ?? null,
      stockFlex: primary?.flex ?? effectiveFlexCode,
      stockOptions: options,
    };
  });

  // Loft — resolved AoA (measured / described / assumed population prior)
  // through the continuous surface at the player's ACTUAL speed.
  const resolvedAoA = resolveAttackAngle(profile);
  const backspinRpm = profile.backspinRpm ?? 0;
  const baseLoft = calculateOptimalLoft({
    speedMph: speed,
    aoaDeg: resolvedAoA.deg,
    spinRpm: backspinRpm,
    launchDeg: profile.launchAngleDeg,
    ballSpeedMph: profile.ballSpeedMph,
    launchChar: profile.launchChar,
    landingAngleDeg: profile.landingAngleDeg,
    conditions: profile.conditions,
    learned,
  });
  const dataAsks = missingDataAsks(profile, resolvedAoA);

  // Aftermarket upgrades: the shaft tool's top picks for these numbers,
  // leaving out shafts sold only as stock in a head (paired per head above).
  const shaftFit = runShaftFit(shaftProfile, 3, { aftermarketOnly: true });
  const shaftById = new Map(shaftsDb.shafts.map((s) => [s.id, s]));
  const shownShafts = shaftFit.picks.flatMap((pick) => {
    const shaft = shaftById.get(pick.weightClass.sourceId);
    return shaft ? [{ pick, shaft }] : [];
  });
  const topShafts = shownShafts.map((x) => x.shaft);
  const shaftTies = Object.fromEntries(
    shownShafts.filter((x) => x.pick.tiedWith?.length).map((x) => [x.shaft.id, x.pick.tiedWith!])
  );
  const shaftReasons = Object.fromEntries(shownShafts.map((x) => [x.shaft.id, x.pick.reasons]));
  const shaftPoints = Object.fromEntries(shownShafts.map((x) => [x.shaft.id, x.pick.score]));

  // The whole head field in the engine's order, with shared places, so a
  // result can show every head's points (and where the golfer's own sits).
  const allPlaces = competitionRanks(scoredHeads.map((x) => x.score));
  const headRanking = scoredHeads.map((x, i) => {
    const lofts = availableLoftsForHand(x.head, profile.dexterity);
    return {
      id: x.head.id,
      name: `${x.head.brand} ${x.head.model}`,
      loft: lofts.length ? nearestLoft(lofts, baseLoft) : null,
      score: x.score,
      place: allPlaces[i],
    };
  });
  const weightWindow = targetWeightWindow(speed, tempo);
  const speedGuide = { weightMin: weightWindow.lo, weightMax: weightWindow.hi, flex: effectiveFlexCode };

  // Golf ball selection
  const allBalls = ballsDb?.balls ?? [];
  const scoredBalls = sortByScoreNeutral(scoreBalls(allBalls, profile), (x) => x.ball.id, tieKey);

  const scoredTour = scoredBalls.filter((x) => x.ball.tier === 'tour');
  // Ranked on fit alone: no brand is guaranteed a slot.
  const tourBalls = scoredTour.slice(0, 2).map((x) => x.ball);

  const premiumBalls = scoredBalls
    .filter((x) => x.ball.tier === 'premium')
    .slice(0, 1)
    .map((x) => x.ball);

  return {
    speedBand,
    matrixKey,
    baseLoft,
    /** How attack angle was obtained — drives the results confidence panel. */
    aoa: { degUsed: resolvedAoA.deg, source: resolvedAoA.source },
    /** Data that would tighten this fit (results-page asks). */
    dataAsks,
    topHeads,
    topHeadsWithStock,
    topShafts,
    headTies,
    shaftTies,
    headPlaces,
    shaftPlaces: shownShafts.map((x) => x.pick.place),
    shaftReasons,
    shaftPoints,
    shaftField: shaftFit.fieldSize,
    headRanking,
    speedGuide,
    needsDraw,
    spinCat,
    tempo,
    hcp,
    tourBalls,
    premiumBalls,
    ballPoints: Object.fromEntries(scoredBalls.map((x) => [x.ball.id, x.score])),
    generatedAt: new Date().toISOString(),
  };
}
