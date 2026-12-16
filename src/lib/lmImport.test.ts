/**
 * TrackMan sessions: unit conversion and the shot filter. All numbers are made up.
 *
 *   npx tsx src/lib/lmImport.test.ts
 */
import { trackmanSessions, sessionToPrefill, observedHeadsFromLmSessions, type TmStrokeGroup } from './lmImport';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; } else { failed++; console.error(`  ✗ ${msg}`); }
}

// TrackMan sends m/s and metres: 45 m/s = 100.7 mph, 220 m = 240.6 yd.
const good = {
  ClubSpeed: 45, BallSpeed: 66, SmashFactor: 1.467, Carry: 220, Total: 240, SpinRate: 2500, LaunchAngle: 12,
  AttackAngle: 2, ClubPath: -1, FaceAngle: 0.5, LandingAngle: 36, MaxHeight: 28, HangTime: 6.4,
};
const group = (Club: string, shots: object[], Tags = ['Qi10 LS']): TmStrokeGroup => ({ Club, Tags, Strokes: shots.map((Measurement) => ({ Measurement })) });

console.log('[a clean session]');
{
  const [s] = trackmanSessions([group('Driver', [good, good, good, good])]);
  assert(s.n === 4 && s.leftOut === 0, 'every good shot is used');
  assert(s.avg.clubSpeedMph === 100.7 && s.avg.ballSpeedMph === 147.6, `m/s → mph (${s.avg.clubSpeedMph}, ${s.avg.ballSpeedMph})`);
  assert(s.avg.carryYds === 240.6 && s.avg.totalYds === 262.5 && s.avg.apexFt === 91.9, 'metres → yards and feet');
  assert(s.avg.smashFactor === 1.47, `smash keeps two decimals (${s.avg.smashFactor})`);
  assert(s.avg.clubPathDeg === -1 && s.avg.faceAngleDeg === 0.5 && s.avg.landingAngleDeg === 36, 'angles carried over');
}

console.log('\n[bad shots are left out]');
{
  const shots = [good, { ...good, SpinRate: 2600 }, { ...good, LaunchAngle: 13 }, good];
  const [s] = trackmanSessions([
    group('Driver', [
      ...shots,
      { BallSpeed: 20 }, // misread
      { ...good, LaunchAngle: 1 }, // topped
      { ...good, BallSpeed: 58, SmashFactor: 1.29 }, // mishit
      { ...good, ClubSpeed: 36, BallSpeed: 53 }, // half swing
    ]),
  ]);
  assert(s.n === 4 && s.leftOut === 4, `four left out, four used (${s.n}, ${s.leftOut})`);
  assert(s.avg.ballSpeedMph === 147.6, 'they do not move the average');
  const [iron] = trackmanSessions([group('7Iron', [{ ...good, LaunchAngle: 2 }, { ...good, LaunchAngle: 2 }])]);
  assert(iron.n === 2, 'a low iron launch is not topped');
  const [wide] = trackmanSessions([group('Driver', [good, good, good, { ...good, Carry: 190, Total: 200 }])]);
  assert(wide.leftOut === 0, 'a short carry alone stays in');
}

console.log('\n[reports that leave numbers out]');
{
  const { Carry: _c, LaunchAngle: _l, ...bare } = good;
  void _c; void _l;
  const [s] = trackmanSessions([group('Driver', [bare, bare, bare])]);
  assert(s.n === 3 && s.avg.carryYds === undefined, 'a report without carry or launch is still read');
  const out = trackmanSessions([group('Driver', [good, good]), { Club: 'Driver', Strokes: [] }, { Club: '5Wood' }, group('Driver', [{ ...good, LaunchAngle: 0 }])]);
  assert(out.length === 1, 'a session with no usable shot is dropped');
  assert(trackmanSessions([{ Club: 'Driver', Strokes: [{ Measurement: good }] }])[0].label === 'Driver', 'no tags → the club is the label');
}

console.log('\n[what goes on to the form and the log]');
{
  const sessions = trackmanSessions([group('Driver', [good, good, good, { BallSpeed: 20 }])]);
  const p = sessionToPrefill(sessions[0], { provider: 'trackman', providerLabel: 'TrackMan', sessions });
  assert(p.source === 'lm-link' && p.ballSpeedMph === 147.6 && p.clubPathDeg === -1, 'the form gets the filtered average');
  const [h] = observedHeadsFromLmSessions(sessions);
  assert(h.n === 3 && h.clubClass === 'driver', 'the log counts only the shots used');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
