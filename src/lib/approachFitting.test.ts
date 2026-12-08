/**
 * Approach-fitting analyzer test (the non-driver path).
 *   npx tsx src/lib/approachFitting.test.ts
 *
 * Uses an invented gap fitting (no drivers): generic labels and made-up
 * numbers chosen to sit inside or outside the approach windows on purpose. It
 * reproduces the scenario this analyzer exists for: it must pick the club that
 * gains carry AND holds a green, and flag the utility club that "wins" on total
 * by running out.
 */
import { analyzeApproachFitting, type MeasuredFitting } from './measuredFit';

let passed = 0, failed = 0;
const assert = (c: boolean, m: string) => { c ? passed++ : (failed++, console.error(`  ✗ ${m}`)); };

// tag, class, n, ball, spin, launch, land, carry, total, gamer?
const H = (tag: string, clubClass: 'fairway-wood' | 'hybrid' | 'iron', n: number, ball: number, spin: number, launch: number, land: number, carry: number, total: number, isGamer = false) => ({
  tag, clubClass, isGamer,
  summary: { n, avg: { clubSpeed: 88, ballSpeed: ball, smash: +(ball / 88).toFixed(3), carry, total, spin, launchAngle: launch, landingAngleDeg: land } },
});

const fitting: MeasuredFitting = {
  hand: 'RH',
  heads: [
    H('wood A 7w', 'fairway-wood', 6, 126.0, 3550, 15.9, 43.0, 193.0, 206.0),
    H('wood B 7w', 'fairway-wood', 6, 128.5, 3400, 14.9, 41.5, 199.5, 215.0),
    H('wood C 7w -1', 'fairway-wood', 7, 130.5, 3250, 14.6, 40.5, 204.0, 219.0),
    H('hybrid A 3H', 'hybrid', 5, 127.5, 3650, 14.7, 42.5, 197.0, 214.5),
    H('utility 18', 'hybrid', 6, 131.5, 2500, 11.6, 31.0, 201.0, 228.0),
    H('gamer 3H', 'hybrid', 5, 126.5, 3000, 13.9, 37.0, 196.0, 216.0, true),
    H('4-iron', 'iron', 4, 122.0, 4600, 15.6, 46.0, 188.0, 199.0),
  ],
};

console.log('[approach analyzer on an invented gap fitting]');
{
  const r = analyzeApproachFitting(fitting);

  assert(r.recommended?.tag === 'wood C 7w -1', `picks wood C, the longest 7-wood that holds (got ${r.recommended?.tag})`);
  assert((r.recommended?.carryVsGamer ?? 0) > 0, 'the pick gains carry over the gamer');
  assert(r.recommended?.fit.descentInWindow === true, 'the pick holds a green (descent in-window)');

  // The utility club at 31° descent is the classic trap: top total (228) but won't hold.
  assert(r.runners.includes('utility 18'), `flags the utility club as a runner (got ${JSON.stringify(r.runners)})`);
  assert(r.recommended?.tag !== 'utility 18', 'does NOT recommend the runner despite its high total');

  // The gamer is excluded from candidates; wood A holds a green but carries
  // least of the 7-woods — a carry tiebreak, not a hold failure.
  assert(r.recommended?.tag !== 'wood A 7w', 'the shortest 7-wood is not the pick');

  // A fairway wood scored on the DRIVER model would look terrible; here it holds.
  const winner = r.scores.find((s) => s.tag === 'wood C 7w -1')!;
  assert(winner.fit.score !== null && winner.fit.score > 0.6, `the winner scores well on its OWN (approach) window (${winner.fit.score})`);
}

console.log('[driver/unknown heads get no approach score]');
{
  const r = analyzeApproachFitting({ heads: [{ tag: 'drv', clubClass: 'driver', summary: { n: 5, avg: { clubSpeed: 113, ballSpeed: 167, smash: 1.48, carry: 275, total: 295, spin: 2400, launchAngle: 13 } } }] });
  assert(r.scores[0].fit.score === null, 'a driver head has no approach (green-holding) score');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
