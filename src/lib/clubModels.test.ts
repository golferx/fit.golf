/**
 * Per-club-type model tests. Session values are invented (the same made-up
 * set as approachFitting.test.ts), chosen to sit inside or outside the
 * approach windows on purpose.
 *   npx tsx src/lib/clubModels.test.ts
 */
import { clubClassFromTrackman, approachFit } from './clubModels';

let passed = 0, failed = 0;
const assert = (c: boolean, m: string) => { c ? passed++ : (failed++, console.error(`  ✗ ${m}`)); };

console.log('[clubClassFromTrackman]');
{
  assert(clubClassFromTrackman('7Wood') === 'fairway-wood', '7Wood → fairway-wood');
  assert(clubClassFromTrackman('3Wood') === 'fairway-wood', '3Wood → fairway-wood');
  assert(clubClassFromTrackman('3Hybrid') === 'hybrid', '3Hybrid → hybrid');
  assert(clubClassFromTrackman('Utility') === 'hybrid', 'Utility → hybrid');
  assert(clubClassFromTrackman('4Iron') === 'iron', '4Iron → iron');
  assert(clubClassFromTrackman('Driver') === 'driver', 'Driver → driver');
  assert(clubClassFromTrackman(undefined) === 'unknown', 'undefined → unknown');
}

console.log('[approachFit — invented gap-fitting sessions]');
{
  // The winner: wood C, a 7-wood at -1° — descent 40.5°, spin 3250, launch 14.6.
  const winner = approachFit('fairway-wood', { landingAngleDeg: 40.5, spinRpm: 3250, launchDeg: 14.6 });
  assert(winner.descentInWindow === true, 'wood C: descent in the fairway-wood window');
  assert((winner.score ?? 0) > 0.6, `wood C scores well (got ${winner.score})`);

  // The utility-club mirage: 31° descent — a runner, won't hold a green.
  const utility = approachFit('fairway-wood', { landingAngleDeg: 31.0, spinRpm: 2500, launchDeg: 11.6 });
  assert(utility.descentInWindow === false, 'utility: descent below window (shallow)');
  assert(utility.notes.some((n) => /run/.test(n)), 'utility flagged as running, not holding');
  assert((utility.score ?? 1) < (winner.score ?? 0), 'utility scores worse than the winner');

  // Wood A also holds (43.0°) — but carry (a separate axis) is why it lost.
  const woodA = approachFit('fairway-wood', { landingAngleDeg: 43.0, spinRpm: 3550, launchDeg: 15.9 });
  assert(woodA.descentInWindow === true, 'wood A also holds a green (descent axis)');
}

console.log('[guards]');
{
  assert(approachFit('driver', { landingAngleDeg: 38 }).score === null, 'driver has no approach window');
  assert(approachFit('unknown', { landingAngleDeg: 40 }).score === null, 'unknown class → null');
  assert(approachFit('hybrid', {}).score === null, 'no landing angle → cannot score green-holding');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
