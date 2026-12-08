/**
 * Catalog integrity + loft/adjustability helper tests.
 *   npx tsx src/lib/clubs.test.ts
 */
import {
  allClubs,
  clubsByCategory,
  effectiveLoftRange,
  loftWindows,
  settingForLoft,
  canCoverLoft,
} from './clubs';
import type { ClubEntry } from './types';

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

const clubs = allClubs();
const byId = (id: string) => clubs.find((c) => c.id === id) as ClubEntry;

console.log('\n[catalog integrity]');
assert(clubs.length >= 20, `seeded a reasonable catalog (got ${clubs.length})`);
assert(new Set(clubs.map((c) => c.id)).size === clubs.length, 'all ids unique');
const brands = new Set(clubs.map((c) => c.brand));
for (const b of ['TaylorMade', 'Callaway', 'Ping', 'Cobra', 'Titleist']) {
  assert(brands.has(b), `catalog covers ${b}`);
}
for (const c of clubs) {
  assert(c.lofts.length > 0, `${c.id} has at least one stock loft`);
  assert(['wood', 'hybrid', 'iron'].includes(c.gappingFamily), `${c.id} valid gappingFamily`);
  assert(c.forgivenessTier >= 1 && c.forgivenessTier <= 5, `${c.id} forgivenessTier 1–5`);
  assert(c.speedMaxMph > c.speedMinMph, `${c.id} speed range sane`);
  if (c.adjustable) {
    const range = c.adjustRange ? Math.min(c.adjustRange.up, c.adjustRange.down) : c.adjustRangeDeg ?? 0;
    assert(range > 0, `${c.id} adjustable → has a range`);
  }
  for (const f of c.fixedLofts ?? []) assert(c.lofts.includes(f), `${c.id} fixedLoft ${f} is one of its stamped lofts`);
}
assert(clubsByCategory('fairway-wood').length >= 5, 'multiple fairway woods');
assert(clubsByCategory('hybrid').length >= 3, 'multiple hybrids');
assert(clubsByCategory('utility-iron').length >= 3, 'multiple utility irons');

console.log('\n[adjustable vs bonded → who can play a 4-wood (≈16.5°)]');
{
  // Adjustable 15° 3-wood (±2°) CAN be set to 16.5° → plays as a 4-wood.
  const adj = byId('tm-qi4d-fairway'); // lofts [15,16.5,18,21,24], ±2°
  const setting = settingForLoft(adj, 16.5);
  assert(!!setting, 'adjustable 3-wood can reach 16.5° (4-wood)');
  assert(canCoverLoft(adj, 16.5), 'canCoverLoft true for adjustable at 16.5°');
  // It can also reach 17° off the 15° head (+2) or 16.5 stamped (0).
  assert(canCoverLoft(adj, 17), 'adjustable reaches 17° within range');
  // Max stamped 24° + 2° = 26°; 27° is beyond every window.
  assert(!canCoverLoft(adj, 27), 'adjustable cannot reach a loft beyond its top window (27°)');

  // Bonded utility wood (adjustable:false, lofts [17,19,21,23]) is LOCKED to
  // stamped lofts — it can play 17° but NOT 18° (no adjustment).
  const bonded = byId('callaway-apex-uw');
  assert(canCoverLoft(bonded, 17), 'bonded head covers its stamped 17°');
  assert(!canCoverLoft(bonded, 18), 'bonded head canNOT reach 18° (no hosel adjustment)');
  const r = effectiveLoftRange(bonded);
  assert(r.min === 17 && r.max === 23, `bonded effective range = stamped span (got ${r.min}-${r.max})`);
}

console.log('\n[partly bonded: adjustable 3W/5W, fixed 7W/9W]');
{
  const mixed = byId('tm-qi4d-max-fairway'); // lofts [15,18,21,24], ±2°, fixedLofts [21,24]
  assert(canCoverLoft(mixed, 19.5), '5-wood (18°) adjusts up to 19.5°');
  assert(canCoverLoft(mixed, 21), 'fixed 7-wood covers its stamped 21°');
  assert(!canCoverLoft(mixed, 22.5), 'fixed 7-wood canNOT be bent to 22.5°');
  const w = loftWindows(mixed).find((x) => x.stamped === 24)!;
  assert(w.min === 24 && w.max === 24, 'fixed 9-wood window is its stamped loft only');
}

console.log('\n[uneven hosel range: Titleist SureFit +1.5 / −0.75]');
{
  const sure = byId('titleist-gts2-fairway'); // lofts [13.5,15,16.5,18,21]
  const r = effectiveLoftRange(sure);
  assert(r.min === 12.75 && r.max === 22.5, `range is 13.5−0.75 … 21+1.5 (got ${r.min}-${r.max})`);
  assert(canCoverLoft(sure, 22.5), 'reaches +1.5° off the 21°');
  assert(!canCoverLoft(sure, 12), 'cannot go 1.5° weaker than 13.5° (only −0.75°)');
}

console.log('\n[utility irons: adjustable crossover vs bonded driving iron]');
{
  const util = byId('ping-icrossover'); // adjustable ±1 (8 settings), lofts [18,20,22.5]
  assert(canCoverLoft(util, 19), 'adjustable crossover reaches 19° (between stamps)');
  const fixedUtil = byId('tm-p-udi'); // adjustable:false, lofts [17,20,22]
  assert(!canCoverLoft(fixedUtil, 18.5), 'bonded driving iron canNOT reach 18.5° between stamps');
  assert(canCoverLoft(fixedUtil, 20), 'bonded driving iron covers its stamped 20°');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
