/**
 * Owner key gate (src/lib/ownerAuth.ts).
 *
 *   npx tsx src/lib/ownerAuth.test.ts
 */
import { isOwnerKey, issueOwnerToken, isOwnerToken, OWNER_SESSION_DAYS } from './ownerAuth';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

const KEY = 'k'.repeat(40);
const DAY = 86_400_000;

console.log('[no key configured → locked]');
delete process.env.OWNER_KEY;
assert(!isOwnerKey(''), 'empty key rejected when unset');
assert(!isOwnerKey('anything'), 'any key rejected when unset');
assert(!isOwnerToken('abc.def'), 'any token rejected when unset');

process.env.OWNER_KEY = 'short';
assert(!isOwnerKey('short'), 'a key under 32 characters never unlocks');

console.log('\n[key check]');
process.env.OWNER_KEY = KEY;
assert(isOwnerKey(KEY), 'the right key passes');
assert(!isOwnerKey(KEY + 'x') && !isOwnerKey(KEY.slice(1)), 'near misses fail');
assert(!isOwnerKey(undefined) && !isOwnerKey(123), 'non-strings fail');

console.log('\n[session tokens]');
const now = Date.UTC(2026, 9, 16);
const token = issueOwnerToken(now);
assert(isOwnerToken(token, now), 'a fresh token is valid');
assert(isOwnerToken(token, now + (OWNER_SESSION_DAYS - 1) * DAY), 'still valid inside the session window');
assert(!isOwnerToken(token, now + (OWNER_SESSION_DAYS + 1) * DAY), 'expired after the session window');
assert(!isOwnerToken(token, now - DAY), 'a token from the future is rejected');
const [issued, sig] = token.split('.');
assert(!isOwnerToken(`${(now + 1).toString(36)}.${sig}`, now + 1), 'changing the issue time breaks the signature');
assert(!isOwnerToken(`${issued}.${'0'.repeat(sig.length)}`, now), 'a forged signature fails');
assert(!isOwnerToken('', now) && !isOwnerToken('nodot', now) && !isOwnerToken(undefined, now), 'malformed tokens fail');

process.env.OWNER_KEY = 'z'.repeat(40);
assert(!isOwnerToken(token, now), 'changing OWNER_KEY signs every browser out');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
