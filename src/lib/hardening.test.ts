/**
 * Input-hardening tests: the OAuth return-path check and the guards that keep
 * the result emails from carrying links or text an attacker chose.
 *
 *   npx tsx src/lib/hardening.test.ts
 */
import { safeReturnPath } from './safeRedirect';
import { cleanName, scrubForEmail, stripLinks } from './emailSafety';
import { safeEqual } from './safeEqual';
import { gearOnlyTag } from './gearTag';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

const ORIGIN = 'https://fit.golf';

console.log('[return path after TheGrint sign-in stays on this site]');
{
  assert(safeReturnPath('/drivertest', ORIGIN) === '/drivertest', 'same-site path kept');
  assert(safeReturnPath('/?mode=bag#start', ORIGIN) === '/?mode=bag#start', 'query and hash kept');
  assert(safeReturnPath('//evil.com', ORIGIN) === '/', 'protocol-relative URL rejected');
  assert(safeReturnPath('/\\evil.com', ORIGIN) === '/', 'backslash trick rejected');
  assert(safeReturnPath('https://evil.com/x', ORIGIN) === '/', 'absolute off-site URL rejected');
  assert(safeReturnPath('evil.com', ORIGIN) === '/', 'bare host rejected');
  assert(safeReturnPath('/\t/evil.com', ORIGIN) === '/', 'control characters rejected');
  assert(safeReturnPath(null, ORIGIN) === '/' && safeReturnPath('', ORIGIN) === '/', 'missing → home');
  assert(safeReturnPath('/' + 'a'.repeat(600), ORIGIN) === '/', 'overlong path rejected');
}

console.log('\n[free text in emails loses its links]');
{
  assert(stripLinks('see https://evil.com/login now', 500) === 'see [link removed] now', 'https URL removed');
  assert(stripLinks('go to www.evil.io today', 500) === 'go to [link removed] today', 'www host removed');
  assert(stripLinks('visit evil-site.com/path', 500) === 'visit [link removed]', 'bare domain removed');
  assert(stripLinks('10.5° loft, spin 2.4k, smash 1.47', 500) === '10.5° loft, spin 2.4k, smash 1.47', 'numbers untouched');
  assert(stripLinks('x'.repeat(50), 10).length === 10, 'length capped');
  assert(stripLinks(42, 10) === '' && stripLinks(undefined, 10) === '', 'non-strings become empty');
  assert(cleanName('Andrew <b>Ajax</b>') === 'Andrew bAjaxb', 'markup characters removed from names');
  assert(cleanName('Bob https://evil.com') === 'Bob', 'links removed from names');
  assert(cleanName("Seán O'Neil-Ruiz") === "Seán O'Neil-Ruiz", 'real names survive');
}

console.log('\n[scrubForEmail swaps or drops objects and cleans the rest]');
{
  const catalog = new Map([['known', { id: 'known', brand: 'Brand', model: 'Model' }]]);
  const out = scrubForEmail(
    {
      note: 'call http://evil.com',
      count: Number.NaN,
      picks: [
        { club: { id: 'known', brand: '<script>' }, loft: 9 },
        { club: { id: 'made-up', brand: 'Fake' }, loft: 9 },
      ],
    },
    (obj) => {
      if (!('club' in obj)) return obj;
      const hit = catalog.get((obj.club as { id: string }).id);
      return hit ? { club: hit, loft: obj.loft } : undefined;
    }
  ) as { note: string; count: number; picks: { club: { brand: string } }[] };
  assert(out.note === 'call [link removed]', 'string fields de-linked');
  assert(out.count === 0, 'non-finite numbers zeroed');
  assert(out.picks.length === 1, 'objects the catalog does not know are dropped');
  assert(out.picks[0].club.brand === 'Brand', "catalog's copy replaces the request's");
}

console.log('\n[secret compare]');
{
  assert(safeEqual('abc', 'abc'), 'equal secrets match');
  assert(!safeEqual('abc', 'abd') && !safeEqual('abc', 'abcd'), 'different secrets and lengths do not');
}

console.log('\n[launch-monitor tags keep equipment words only]');
{
  assert(gearOnlyTag('Qi10 LS 9°') === 'Qi10 LS 9°', 'model codes, loft and LS survive');
  assert(gearOnlyTag("John's driver") === 'driver', 'a name is dropped');
  assert(gearOnlyTag('Sarah Qi4D LS 9') === 'Qi4D LS 9', 'a leading name is dropped, the gear kept');
  assert(gearOnlyTag('rehit after lunch with Mike') === 'rehit', 'notes and names are dropped');
  assert(gearOnlyTag('') === 'session' && gearOnlyTag(42) === 'session', 'nothing left → "session"');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
