/**
 * Leaves misreads and mishits out of a session before it is averaged, so one
 * bad shot doesn't move the numbers a golfer is fitted on.
 *
 * The rules and limits are the ones the public shaft-performance dataset uses
 * (scripts/shaft-performance/build.py), applied within one session:
 *
 *   1. No ball speed, carry or launch: the monitor didn't read the shot. A
 *      number the whole session lacks isn't held against any one shot.
 *   2. Driver or fairway wood launched under 3°: topped.
 *   3. Club speed more than 8% from the session's median: not a full swing.
 *   4. Smash factor more than 0.07 below the session's median: a mishit.
 *   5. Ball speed, launch or spin more than 3.5 robust standard deviations from
 *      the session's median, with floors so a tight group isn't cut.
 *
 * Direction, curve and distance never remove a shot: those are results.
 */
import type { ClubClass } from './clubModels';
import type { LMShot } from './lmImport';

export const TOPPED_LAUNCH_DEG = 3;
export const CLUB_SPEED_BAND = 0.08;
export const SMASH_DROP = 0.07;
export const ROBUST_Z = 3.5;
/** Typical spread within a session; a smaller measured spread is raised to it. */
export const SPREAD_FLOOR = { ballSpeedMph: 2.5, launchDeg: 1.5, spinRpm: 400 } as const;
/** Shots needed before a shot can be judged against the session's median. */
const MIN_FOR_MEDIAN = 3;
const MIN_FOR_SPREAD = 4;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The shots worth averaging, and how many were left out. */
export function dropBadShots(shots: LMShot[], clubClass: ClubClass): { kept: LMShot[]; leftOut: number } {
  const flat = clubClass === 'driver' || clubClass === 'fairway-wood';
  // A report can be set up without carry or launch; its shots are still good.
  const expected = (['ballSpeedMph', 'carryYds', 'launchDeg'] as const).filter((k) => shots.some((s) => isNum(s[k])));
  let kept = shots.filter(
    (s) =>
      expected.every((k) => isNum(s[k]) && (k === 'launchDeg' || (s[k] as number) > 0)) &&
      !(flat && isNum(s.launchDeg) && s.launchDeg < TOPPED_LAUNCH_DEG)
  );

  const againstMedian = (key: 'clubSpeedMph' | 'smashFactor', ok: (v: number, m: number) => boolean) => {
    const vals = kept.map((s) => s[key]).filter(isNum);
    if (vals.length < MIN_FOR_MEDIAN) return;
    const m = median(vals);
    kept = kept.filter((s) => !isNum(s[key]) || ok(s[key] as number, m));
  };
  againstMedian('clubSpeedMph', (v, m) => Math.abs(v - m) / m <= CLUB_SPEED_BAND);
  againstMedian('smashFactor', (v, m) => v >= m - SMASH_DROP);

  if (kept.length >= MIN_FOR_SPREAD) {
    const group = kept;
    const far = (key: keyof typeof SPREAD_FLOOR) => {
      const vals = group.map((s) => s[key]).filter(isNum);
      if (vals.length < MIN_FOR_SPREAD) return () => false;
      const m = median(vals);
      const spread = Math.max(median(vals.map((v) => Math.abs(v - m))) * 1.4826, SPREAD_FLOOR[key]);
      return (s: LMShot) => isNum(s[key]) && Math.abs((s[key] as number) - m) / spread > ROBUST_Z;
    };
    const tests = [far('ballSpeedMph'), far('launchDeg'), far('spinRpm')];
    kept = group.filter((s) => !tests.some((t) => t(s)));
  }
  return { kept, leftOut: shots.length - kept.length };
}
