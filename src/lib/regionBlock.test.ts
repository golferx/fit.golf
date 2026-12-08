/**
 * The EU/EEA/UK/Swiss block: who gets the notice, and what stays open.
 *
 *   npx tsx src/lib/regionBlock.test.ts
 */
import { isRegionBlocked, BLOCKED_COUNTRIES, REGION_BLOCK_HTML, productAnalyticsAllowed } from './regionBlock';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('[who is blocked]');
for (const c of ['DE', 'FR', 'IE', 'GB', 'CH', 'NO', 'IS', 'LI', 'RE', 'gb']) {
  assert(isRegionBlocked(c, '/'), `${c} gets the notice`);
}
for (const c of ['US', 'CA', 'MX', 'AU', 'JP', 'JE', 'TR']) {
  assert(!isRegionBlocked(c, '/'), `${c} gets the site`);
}
assert(BLOCKED_COUNTRIES.size === 27 + 7 + 3 + 2, 'EU 27 + 7 EU regions + 3 EEA + UK + CH');

console.log('\n[what stays open]');
assert(!isRegionBlocked(null, '/'), 'no country header (local dev): the site');
assert(!isRegionBlocked('', '/'), 'empty header: the site');
assert(!isRegionBlocked('GB', '/api/awin-conversion'), "Awin's sale reports still arrive from Europe");
assert(!isRegionBlocked('DE', '/api/cron/retention'), 'cron jobs still run');
assert(isRegionBlocked('DE', '/api/recommend'), 'the fitting API is blocked too');
assert(isRegionBlocked('DE', '/privacy'), 'every page is blocked, so no analytics load');

console.log('\n[the notice]');
assert(REGION_BLOCK_HTML.includes('United States and Canada'), 'says where the site is offered');
assert(!REGION_BLOCK_HTML.includes('<script'), 'loads no scripts');

console.log('\n[PostHog is off for Quebec]');
assert(!productAnalyticsAllowed('CA', 'QC'), 'Quebec: off');
assert(!productAnalyticsAllowed('ca', 'qc'), 'case does not matter');
assert(productAnalyticsAllowed('CA', 'ON'), 'Ontario: on');
assert(productAnalyticsAllowed('CA', null), 'Canada, province unknown: on');
assert(productAnalyticsAllowed('US', 'QC'), 'a US region code that happens to read QC: on');
assert(productAnalyticsAllowed(null, null), 'no headers (local development): on');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
