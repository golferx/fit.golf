/**
 * Shop links: shafts go to 2nd Swing's shaft page filtered to exactly that
 * shaft (used only when it's no longer made), or get no link at all.
 *
 *   npx tsx src/lib/affiliateLinks.test.ts
 */
import { build2ndSwingShaftUrl, getShopLinks, buildAffiliateUrl } from './affiliateLinks';
import secondSwingFilters from './secondSwingFilters.json';
import shaftsDb from './shafts.json';
import clubsDb from './clubs.json';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('[a mapped shaft links to its exact 2nd Swing filter]');
{
  const url = build2ndSwingShaftUrl('Project X', 'HZRDUS Black Gen 5', false);
  assert(url === 'https://www.2ndswing.com/accessories/driver-shafts?g2_brand=Project+X&g2_model=HZRDUS+Black+Gen5', `new + used: ${url}`);
  const used = build2ndSwingShaftUrl('Project X', 'HZRDUS Black Gen 5', true);
  assert(used?.endsWith('&new_used_filter=Used') === true, `used only: ${used}`);
  const mitsu = build2ndSwingShaftUrl('Mitsubishi', "Kai'li White", false);
  assert(mitsu?.includes('g2_brand=Mitsubishi+Golf') === true, "2nd Swing's own brand label is used");
}

console.log('\n[no exact filter, no link]');
{
  assert(build2ndSwingShaftUrl('Aldila', 'ROGUE ∞ White', false) === null, 'unmapped line gives null');
  const links = getShopLinks({ brand: 'Aldila', model: 'ROGUE ∞ White 70', line: 'ROGUE ∞ White', type: 'shaft' });
  assert(links.length === 0, 'getShopLinks returns nothing');
  assert(buildAffiliateUrl({ brand: 'Aldila', model: 'ROGUE ∞ White 70', line: 'ROGUE ∞ White', type: 'shaft' }) === null, 'buildAffiliateUrl returns null');
  assert(!JSON.stringify(getShopLinks({ brand: 'Fujikura', model: 'Ventus Blue VeloCore+ 6', line: 'Ventus Blue VeloCore+', type: 'shaft' })).includes('?q='), 'no ?q= search URLs (2nd Swing ignores them)');
}

console.log('\n[the filter file matches the catalog]');
{
  const shafts = (shaftsDb as { shafts: { brand: string; model: string; line?: string }[] }).shafts;
  const lines = new Set(shafts.map((s) => `${s.brand}|${s.line ?? s.model}`));
  const keys = Object.keys(secondSwingFilters.shafts);
  const stale = keys.filter((k) => !lines.has(k));
  assert(stale.length === 0, `every filter key is a catalog shaft line (stale: ${stale.join(', ')})`);
  assert(keys.length >= 30, `most lines are mapped (${keys.length} of ${lines.size})`);
}

console.log('\n[bag-fit clubs link to their exact filter, or not at all]');
{
  const fw = buildAffiliateUrl({ brand: 'Ping', model: 'G440 Max Fairway', type: 'fairway-wood', id: 'ping-g440-max-fairway' });
  assert(fw === 'https://www.2ndswing.com/golf-clubs/fairway-woods?g2_brand=Ping&g2_model=G440+MAX', `fairway wood: ${fw}`);
  const hy = buildAffiliateUrl({ brand: 'Titleist', model: 'GT2 Hybrid', type: 'hybrid', id: 'titleist-gt2-hybrid' });
  assert(hy === 'https://www.2ndswing.com/golf-clubs/hybrids?g2_brand=Titleist&g2_model=GT2', `hybrid: ${hy}`);
  const ui = buildAffiliateUrl({ brand: 'Ping', model: 'iCrossover', type: 'utility-iron', id: 'ping-icrossover' });
  assert(ui === 'https://www.2ndswing.com/golf-clubs?g2_category=Utility+Iron&g2_brand=Ping&g2_model=iCrossover', `utility iron: ${ui}`);
  const mini = buildAffiliateUrl({ brand: 'Titleist', model: 'GTS300 Mini', type: 'fairway-wood', id: 'titleist-gts300-mini' });
  assert(mini === 'https://www.2ndswing.com/golf-clubs/drivers?g2_brand=Titleist&g2_model=GTS300+Mini', `mini driver: ${mini}`);
  assert(buildAffiliateUrl({ brand: 'Callaway', model: 'Apex UW', type: 'hybrid', id: 'callaway-apex-uw' }) === null, 'only an older generation listed, no link');
  const ids = new Set(Object.values(clubsDb as Record<string, unknown>).flatMap((v) => (Array.isArray(v) ? (v as { id: string }[]).map((c) => c.id) : [])));
  const stale = Object.keys(secondSwingFilters.clubs).filter((k) => !ids.has(k));
  assert(stale.length === 0, `every club key is a catalog club (stale: ${stale.join(', ')})`);
}

console.log('\n[other products are unchanged]');
{
  const head = getShopLinks({ brand: 'TaylorMade', model: 'Qi10 LS', type: 'head' });
  assert(head.length === 1 && head[0].url.includes('2ndswing.com/golf-clubs/drivers/'), 'heads still get their product page');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
