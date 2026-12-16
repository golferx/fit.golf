/**
 * Foresight CSV import and the shot filter. Every number and name here is made
 * up; only the layout matches a real export.
 *
 *   npx tsx src/lib/foresightCsv.test.ts
 */
import { parseForesightCsv, MAX_CSV_CHARS } from './foresightCsv';
import { dropBadShots } from './shotFilter';
import { learnableSessions, observedHeadsFromLmSessions, sessionToPrefill, LmError, type LMShot } from './lmImport';
import { gearOnlyTag } from './gearTag';
import { aggregateLearning, type FittingObservation } from './fittingObservations';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}
function errorCode(fn: () => unknown): string {
  try { fn(); return 'none'; } catch (e) { return e instanceof LmError ? e.code : 'other'; }
}

const HEAD =
  ',Date,Time,Carry,Total,Peak Height,Offline,Curve,Descent Angle,Hang Time,Ball Speed,Launch Angle,Launch Direction,' +
  'Side Spin,Back Spin,Total Spin,Spin Axis Tilt,Club Speed,Club Speed at Impact,Smash Factor,Angle of Attack,Club Path,' +
  'Face to Path,Lie Angle,Dynamic Loft,Closure Rate,Horizontal Impact,Vertical Impact,Face to Target,';
interface Row { carry?: number; apex?: number; hang?: number; ball: number; launch: number; spin: number; club?: number; smash?: number; aoa?: string }
const line = (n: number, r: Row) =>
  `${n},01/02/2026,3:0${n}:00 PM Pacific Standard Time,${r.carry ?? ''},${r.carry ? r.carry + 15 : ''},${r.apex ?? ''},5.0 L,3 L,34.0,${r.hang ?? ''},` +
  `${r.ball.toFixed(1)},${r.launch.toFixed(1)},1.0 L,100 L,${r.spin},${r.spin},2.0 L,${r.club ?? ''},${r.club ?? ''},${r.smash ?? ''},${r.aoa ?? ''},` +
  (r.club ? '1.0 O-I,2.0 CL,9.0 UP,15.0,2500,5.0 T,10.0 HI,3.0 CL,' : ',,,,,,,');
const block = (club: string, notes: string, rows: Row[]) =>
  [`${club},${notes}`, HEAD, ...rows.map((r, i) => line(i + 1, r)), 'Average,,,100.0,110.0,50.0,,,,,90.0,9.0,,,1500,1500,,,,,,,,,,,,,,', '', ''].join('\n');

const good: Row = { carry: 230, apex: 80, hang: 6.2, ball: 140, launch: 12, spin: 2500, club: 96, smash: 1.46, aoa: '2.0 UP' };
const driver = block('Dr', 'Qi10 LS smoke black 60g Jordan', [
  good,
  { ...good, ball: 142, launch: 13, spin: 2600, aoa: '1.0 UP' },
  { ...good, ball: 138, launch: 11, spin: 2400, aoa: '1.0 DOWN' },
  { ball: 5, launch: 0, spin: 0 }, // misread: no flight
  { ...good, ball: 141, launch: 12, spin: 2500, aoa: '2.0 UP' },
]);
const wood: Row = { carry: 205, apex: 62, hang: 5.6, ball: 132, launch: 11, spin: 3200 };
const woods = (club: string) =>
  block(club, 'Stealth 75x', [wood, { ...wood, ball: 133 }, { ...wood, launch: 2.1 }, { ...wood, ball: 98 }, { ...wood, ball: 131 }, { ...wood, ball: 132 }]);
const FILE = `Jordan Sample,Shot Analysis\n\n${driver}${woods('4w')}${woods('7w')}`;

console.log('[a Foresight export becomes one session per club]');
{
  const r = parseForesightCsv(FILE);
  assert(r.provider === 'foresight' && r.sessions.length === 3, 'three clubs → three sessions');
  const [d, w4, w7] = r.sessions;
  assert(d.club === 'Driver' && w4.club === '4Wood' && w7.club === '7Wood', 'Dr, 4w, 7w read as clubs');
  assert(d.label === 'Qi10 LS smoke black 60g Jordan', 'typed setup kept as the label the golfer sees');
  assert(d.n === 4 && d.leftOut === 1, 'the misread is left out and counted');
  assert(d.avg.ballSpeedMph === 140.3, `ball speed is our average, not the file's (${d.avg.ballSpeedMph})`);
  assert(d.avg.attackDeg === 1, `DOWN counts as negative (${d.avg.attackDeg})`);
  assert(d.avg.smashFactor === 1.46 && d.avg.clubSpeedMph === 96, 'club numbers read');
  assert(w4.n === 4 && w4.leftOut === 2, 'topped and weak wood shots left out');
  assert(w4.avg.clubSpeedMph === undefined && w4.avg.attackDeg === undefined, 'blank club numbers stay blank, not zero');
}

console.log('\n[no name, date or time goes any further]');
{
  const r = parseForesightCsv(FILE);
  const heads = observedHeadsFromLmSessions(r.sessions);
  assert(!/Sample|Pacific|2026/.test(JSON.stringify(r)), 'the first line, dates and times are never read');
  assert(heads.length === 3 && heads[0].clubClass === 'driver' && heads[1].clubClass === 'fairway-wood', 'club class set for the log');
  assert(gearOnlyTag(r.sessions[0].label) === 'Qi10 LS smoke black 60g', 'a name typed next to the setup is dropped before storage');
  assert(gearOnlyTag('Qi10 tour kaili blue 70s') === 'Qi10 tour kaili blue 70s', 'Kai’li typed without the apostrophe is kept');
  const p = sessionToPrefill(r.sessions[0], r);
  assert(p.source === 'lm-file' && p.clubSpeedMph === 96 && p.backspinRpm === 2500, 'prefill carries the averages');
  assert(p.clubPathDeg === null && p.faceAngleDeg === null, 'path and face left blank: handedness is unknown');
}

console.log('\n[layout differences]');
{
  assert(parseForesightCsv('﻿' + FILE.replace(/\n/g, '\r\n')).sessions.length === 3, 'BOM and Windows line ends');
  const moved = FILE.replaceAll('Carry,Total,', 'Extra,Carry,Total,').replace(/Standard Time,/g, 'Standard Time,9,');
  assert(parseForesightCsv(moved).sessions[0].avg.ballSpeedMph === 140.3, 'columns found by name, not position');
  const quoted = FILE.replace('Dr,Qi10 LS smoke black 60g Jordan', 'Dr,"Qi10 LS, smoke black"');
  assert(parseForesightCsv(quoted).sessions[0].label === 'Qi10 LS, smoke black', 'quoted cell with a comma');
  assert(parseForesightCsv(`X,Shot Analysis\n\n${block('PW', '', [{ ...wood, launch: 25 }])}`).sessions[0].label === 'PW Wedge', 'no notes → the club is the label');
}

console.log('\n[files it should refuse]');
{
  assert(errorCode(() => parseForesightCsv('a,b\n1,2')) === 'empty', 'some other CSV');
  assert(errorCode(() => parseForesightCsv('')) === 'empty', 'empty file');
  assert(errorCode(() => parseForesightCsv('x'.repeat(MAX_CSV_CHARS + 1))) === 'too-large', 'oversized file');
  const kmh: Row = { ...good, carry: 210, apex: 24, ball: 225, club: 154 };
  assert(errorCode(() => parseForesightCsv(`X,S\n\n${block('Dr', 'a', [kmh, kmh, kmh])}`)) === 'units', 'metres and km/h');
  const ms: Row = { ...good, carry: 210, apex: 24, ball: 62.6, club: 43 };
  assert(errorCode(() => parseForesightCsv(`X,S\n\n${block('Dr', 'a', [ms, ms, ms])}`)) === 'units', 'metres and m/s');
}

console.log('\n[shot filter]');
{
  const s: LMShot = { clubSpeedMph: 100, ballSpeedMph: 147, smashFactor: 1.47, carryYds: 250, launchDeg: 12, spinRpm: 2400 };
  const spread = [s, { ...s, spinRpm: 2900, launchDeg: 14 }, { ...s, spinRpm: 2000, launchDeg: 10 }, { ...s, ballSpeedMph: 144, smashFactor: 1.44 }];
  assert(dropBadShots(spread, 'driver').leftOut === 0, 'normal spread is kept');
  assert(dropBadShots([...spread, { ...s, smashFactor: 1.35, ballSpeedMph: 135 }], 'driver').leftOut === 1, 'mishit left out');
  assert(dropBadShots([...spread, { ...s, clubSpeedMph: 80, ballSpeedMph: 118 }], 'driver').leftOut === 1, 'half swing left out');
  assert(dropBadShots([...spread, { ...s, spinRpm: 6500 }], 'driver').leftOut === 1, 'spin misread left out');
  assert(dropBadShots([...spread, { ...s, carryYds: 205 }], 'driver').leftOut === 0, 'a short carry alone is a result, not an error');
  assert(dropBadShots([{ ...s, launchDeg: 2 }, s], 'iron').leftOut === 0, 'low launch only counts as topped for driver and woods');
  assert(dropBadShots([s, { ...s, smashFactor: 1.3 }], 'driver').leftOut === 0, 'two shots are too few to say which one is off');
}

console.log('\n[what may join the learning data]');
{
  const r = parseForesightCsv(FILE);
  assert(learnableSessions(r.sessions).length === 3, 'driver with club numbers, and woods, qualify');
  const bare = parseForesightCsv(`X,S\n\n${block('Dr', 'a', [1, 2, 3].map(() => ({ ...good, club: undefined, smash: undefined, aoa: undefined })))}`);
  assert(bare.sessions.length === 1 && learnableSessions(bare.sessions).length === 0, 'driver without club speed and attack angle does not');
  const head = (total: number, clubSpeed: number) => ({
    tag: 'h', clubClass: 'fairway-wood' as const, n: 5,
    avg: { clubSpeed, ballSpeed: 132, smash: 0, carry: total - 10, total, spin: 3300, launchAngle: 12 },
  });
  const obs = (clubSpeed: number): FittingObservation => ({ seq: 1, at: '2026-12-16T00:00:00Z', source: 'user-csv', heads: [head(210, clubSpeed), head(215, clubSpeed)] });
  const none = aggregateLearning([obs(0)]).byClass['fairway-wood'];
  assert(none?.n === 1 && Object.keys(none.bySpeedBand).length === 0, 'no club speed → counted, but in no speed band');
  assert(aggregateLearning([obs(90)]).byClass['fairway-wood']?.bySpeedBand['84to96']?.n === 1, 'with club speed → filed under its band');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
