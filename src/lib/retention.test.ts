/**
 * Retention rules: backfill TTLs for records written before retention existed,
 * and the Awin session-link scrub.
 *
 * Run: npx tsx src/lib/retention.test.ts
 */
import { RETENTION_SECONDS, LEGACY_GRACE_SECONDS, backfillTtlSeconds, scrubAwinRecord } from './retention';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

const DAY = 86400;
const now = Date.parse('2026-09-28T12:00:00Z');
const daysAgo = (d: number) => new Date(now - d * DAY * 1000).toISOString();

console.log('[backfill TTL: remaining lifetime, never under the grace period]');
{
  const ttl = backfillTtlSeconds(daysAgo(30), RETENTION_SECONDS.share, now);
  assert(ttl === 60 * DAY, `30-day-old share keeps its last 60 days (got ${ttl && ttl / DAY})`);
  assert(backfillTtlSeconds(daysAgo(89), RETENTION_SECONDS.share, now) === LEGACY_GRACE_SECONDS, '1 day left → raised to the 7-day grace');
  assert(backfillTtlSeconds(daysAgo(200), RETENTION_SECONDS.share, now) === LEGACY_GRACE_SECONDS, 'already past 90 days → 7-day grace, not immediate');
  assert(backfillTtlSeconds(daysAgo(100), RETENTION_SECONDS.feedback, now) === 630 * DAY, '100-day-old feedback keeps its last 630 days');
  assert(backfillTtlSeconds(undefined, RETENTION_SECONDS.share, now) === null, 'no timestamp → left alone');
  assert(backfillTtlSeconds('garbage', RETENTION_SECONDS.share, now) === null, 'bad timestamp → left alone');
}

console.log('\n[Awin scrub: session link goes at 24 months, money stays]');
{
  const base = {
    id: 'x', saleAmount: 100, commission: 1, currency: 'USD', productId: 'test-head',
    clickref2: 'sess123', rawParams: { clickref: 'head_rank1_test-head', clickref2: 'sess123', saleamount: '100' },
  };
  assert(scrubAwinRecord({ ...base, receivedAt: daysAgo(100) }, now) === null, 'young report without a secret → unchanged');

  const old = scrubAwinRecord({ ...base, receivedAt: daysAgo(731) }, now);
  assert(!!old && old.clickref2 === undefined, 'old report loses clickref2');
  assert(!!old && old.rawParams?.clickref2 === undefined, 'old report loses rawParams.clickref2');
  assert(!!old && old.saleAmount === 100 && old.commission === 1 && old.productId === 'test-head', 'money + product fields kept');
  assert(!!old && old.rawParams?.clickref === 'head_rank1_test-head', 'product click reference kept');

  const withSecret = scrubAwinRecord({ ...base, receivedAt: daysAgo(10), rawParams: { ...base.rawParams, secret: 's3cret' } }, now);
  assert(!!withSecret && withSecret.rawParams?.secret === undefined, 'stored webhook secret removed at any age');
  assert(!!withSecret && withSecret.clickref2 === 'sess123', 'young report keeps its session link when only the secret is removed');

  const scrubbed = scrubAwinRecord({ ...base, receivedAt: daysAgo(731) }, now)!;
  assert(scrubAwinRecord(scrubbed, now) === null, 'already-scrubbed report → unchanged (idempotent)');
  assert(scrubAwinRecord({ ...base, receivedAt: undefined }, now) === null, 'no receivedAt and no secret → unchanged');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
