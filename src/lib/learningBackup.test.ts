/**
 * Learning-data backup: encryption round trip, tamper and wrong-passphrase
 * rejection, file naming, and reading every fitobs:* key.
 *
 * Run: npx tsx src/lib/learningBackup.test.ts
 */
import { backupPath, decryptSnapshot, encryptSnapshot, readLearningKeys, type LearningSnapshot, type RawKvReader } from './learningBackup';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}
function throws(fn: () => unknown, pattern: RegExp, msg: string) {
  try { fn(); assert(false, `${msg} (did not throw)`); } catch (err) {
    assert(pattern.test(err instanceof Error ? err.message : String(err)), `${msg} (threw: ${err})`);
  }
}

const PASS = 'correct horse battery staple';
const snapshot: LearningSnapshot = {
  format: 'clubfit-learning-backup',
  version: 1,
  createdAt: '2026-09-29T09:30:00.000Z',
  keys: {
    'fitobs:seq': '2',
    'fitobs:log:1': JSON.stringify({ at: '2026-06-01T00:00:00Z', swingSpeed: 104 }),
    'fitobs:log:2': JSON.stringify({ at: '2026-07-01T00:00:00Z', swingSpeed: 92 }),
  },
};

console.log('[encryption]');
{
  const file = encryptSnapshot(snapshot, PASS);
  assert(file.subarray(0, 4).toString() === 'CFBK' && file[4] === 1, 'file starts with CFBK + version 1');
  assert(JSON.stringify(decryptSnapshot(file, PASS)) === JSON.stringify(snapshot), 'round trip returns the same snapshot');
  assert(!file.includes(Buffer.from('fitobs')) && !file.includes(Buffer.from('swingSpeed')), 'no plaintext in the file');
  assert(!encryptSnapshot(snapshot, PASS).equals(file), 'fresh salt + nonce each time');

  throws(() => decryptSnapshot(file, 'wrong'), /wrong passphrase/, 'wrong passphrase is rejected');
  const tampered = Buffer.from(file);
  tampered[40] ^= 1;
  throws(() => decryptSnapshot(tampered, PASS), /damaged/, 'a flipped byte is rejected');
  const relabeled = Buffer.from(file);
  relabeled[4] = 2;
  throws(() => decryptSnapshot(relabeled, PASS), /version 2/, 'unknown format version is rejected');
  throws(() => decryptSnapshot(Buffer.from('{"not":"a backup"}'), PASS), /not a clubfit learning backup/, 'other files are rejected');
  throws(() => encryptSnapshot(snapshot, ''), /passphrase required/, 'empty passphrase is refused');
}

console.log('\n[file naming]');
{
  assert(backupPath(new Date('2026-09-29T09:30:00Z')) === 'learning/2026/2026-09-29.cfbk', 'learning/<year>/<date>.cfbk');
  assert(backupPath(new Date('2027-01-01T00:00:01Z')) === 'learning/2027/2027-01-01.cfbk', 'year folder follows the date');
}

console.log('\n[reading fitobs:* keys]');
function fakeKv(store: Record<string, string | { type: string }>, pageSize = 2): RawKvReader {
  const names = Object.keys(store);
  return {
    async scan(cursor, opts) {
      const matching = names.filter((k) => k.startsWith(opts.match.replace('*', '')));
      const at = Number(cursor);
      const next = at + pageSize >= matching.length ? '0' : String(at + pageSize);
      return [next, matching.slice(at, at + pageSize)];
    },
    async mget(...keys) {
      return keys.map((k) => (typeof store[k] === 'string' ? (store[k] as string) : null));
    },
    async type(key) {
      const v = store[key];
      return v === undefined ? 'none' : typeof v === 'string' ? 'string' : v.type;
    },
  };
}
(async () => {
  const keys = await readLearningKeys(fakeKv({
    'fitobs:log:10': '{"n":10}',
    'fitobs:seq': '10',
    'fitobs:log:2': '{"n":2}',
    'share:abc': '{"not":"learning data"}',
    'fitobs:log:1': '{"n":1}',
  }));
  assert(JSON.stringify(Object.keys(keys)) === JSON.stringify(['fitobs:log:1', 'fitobs:log:2', 'fitobs:log:10', 'fitobs:seq']), `all fitobs keys across scan pages, sorted (got ${Object.keys(keys)})`);
  assert(keys['fitobs:log:2'] === '{"n":2}', 'values copied exactly as stored');
  assert(!('share:abc' in keys), 'other data is not included');

  let err = '';
  try {
    await readLearningKeys(fakeKv({ 'fitobs:seq': '1', 'fitobs:stats': { type: 'hash' } }));
  } catch (e) { err = e instanceof Error ? e.message : String(e); }
  assert(/fitobs:stats is a hash/.test(err), 'a non-string fitobs key stops the backup instead of being skipped');

  const gone = fakeKv({ 'fitobs:seq': '1' });
  const scan = gone.scan.bind(gone);
  gone.scan = async (c, o) => { const [n, b] = await scan(c, o); return [n, [...b, 'fitobs:log:9']]; };
  assert(Object.keys(await readLearningKeys(gone)).join() === 'fitobs:seq', 'a key deleted between scan and read is skipped');
})().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
});
