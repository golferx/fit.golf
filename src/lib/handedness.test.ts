/**
 * Handedness filtering (basic hand-availability in the driver engine).
 *   npx tsx src/lib/handedness.test.ts
 *
 * Confirms: default data (no flags) is a no-op; a one-hand-only model is
 * excluded for the other hand; one-hand-only lofts drop for the other hand.
 */
import { headAvailableForHand, availableLoftsForHand, scoreHeads } from './fittingEngine';
import type { HeadEntry, SwingProfile } from './types';

let passed = 0, failed = 0;
const assert = (c: boolean, m: string) => { c ? passed++ : (failed++, console.error(`  ✗ ${m}`)); };

const head = (o: Partial<HeadEntry>): HeadEntry => ({
  id: 'h', brand: 'B', model: 'M', family: 'versatile-distance',
  loftOptions: [9, 10.5, 12], adjustable: true, adjustRangeDeg: 2, adjustability: 'full',
  cgProfile: 'mid', headSizeCC: 460, moiRating: 'high', spinChar: 'mid', launchChar: 'mid',
  forgivenessTier: 4, speedMinMph: 90, speedMaxMph: 120,
  drawBiasAvailable: false, drawBiasBuiltIn: false,
  ...o,
} as HeadEntry);

console.log('[headAvailableForHand: default both, one-hand exclusions]');
{
  assert(headAvailableForHand(head({}), 'Left Handed'), 'no flags → available LH (default)');
  assert(headAvailableForHand(head({}), 'Right Handed'), 'no flags → available RH (default)');
  assert(!headAvailableForHand(head({ hasLH: false }), 'Left Handed'), 'hasLH:false → excluded for LH');
  assert(headAvailableForHand(head({ hasLH: false }), 'Right Handed'), 'hasLH:false → still fine for RH');
  assert(!headAvailableForHand(head({ hasRH: false }), 'Right Handed'), 'hasRH:false → excluded for RH');
}

console.log('[availableLoftsForHand: drop the opposite hand’s one-hand-only lofts]');
{
  const h = head({ loftOptions: [8, 9, 10.5, 12], loftsRhOnly: [8] });
  assert(JSON.stringify(availableLoftsForHand(h, 'Right Handed')) === JSON.stringify([8, 9, 10.5, 12]), 'RH keeps the RH-only 8°');
  assert(JSON.stringify(availableLoftsForHand(h, 'Left Handed')) === JSON.stringify([9, 10.5, 12]), 'LH drops the RH-only 8°');
  assert(JSON.stringify(availableLoftsForHand(head({}), 'Left Handed')) === JSON.stringify([9, 10.5, 12]), 'no flags → all lofts');
}

console.log('[scoreHeads: excludes unavailable heads for the profile’s hand]');
{
  const profile = {
    clubSpeedMph: 100, spinCategory: 'moderate', dexterity: 'Left Handed',
    needsDrawBias: false, handicap: 'mid_8to14',
  } as unknown as SwingProfile;
  const heads = [head({ id: 'both' }), head({ id: 'rh-only', hasLH: false })];
  const scored = scoreHeads(heads, profile, ['versatile-distance']);
  const ids = scored.map((s) => s.head.id);
  assert(ids.includes('both'), 'both-hand head kept for LH player');
  assert(!ids.includes('rh-only'), 'RH-only head excluded for LH player');

  const rhProfile = { ...profile, dexterity: 'Right Handed' } as SwingProfile;
  const scoredRh = scoreHeads(heads, rhProfile, ['versatile-distance']);
  assert(scoredRh.length === 2, 'both heads kept for RH player (no exclusions)');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
