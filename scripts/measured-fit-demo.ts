/**
 * Prototype demo: feed a SYNTHETIC 10-head driver fitting into the measured-fit
 * analyzer and print the nuanced, confidence-weighted readout.
 * Run: npx tsx scripts/measured-fit-demo.ts
 *
 * All numbers are synthetic and illustrative — modeled on typical driver-fitting
 * ranges for a ~100 mph club-speed player, in the shape most launch-monitor
 * reports provide (session averages + a per-head consistency/SD row + shot
 * count). Head labels are generic placeholders. Nothing here is transcribed
 * from a real fitting or report.
 */
import {
  analyzeFitting,
  optimalSpin,
  type MeasuredFitting,
  type MeasuredHeadSession,
} from '../src/lib/measuredFit';

const s = (
  tag: string,
  spinClass: MeasuredHeadSession['spinClass'],
  n: number,
  a: [number, number, number, number, number, number, number, number], // cs,bs,sm,carry,total,spin,launch,aoa
  sd: [number, number, number, number, number], // bs,total,carry,spin,launch
  extra: Partial<MeasuredHeadSession> = {}
): MeasuredHeadSession => ({
  tag,
  spinClass,
  ...extra,
  summary: {
    n,
    avg: { clubSpeed: a[0], ballSpeed: a[1], smash: a[2], carry: a[3], total: a[4], spin: a[5], launchAngle: a[6], attackAngle: a[7] },
    sd: { ballSpeed: sd[0], total: sd[1], carry: sd[2], spin: sd[3], launchAngle: sd[4] },
  },
});

const fitting: MeasuredFitting = {
  player: 'Example player (synthetic)',
  date: 'undated',
  source: 'synthetic',
  hand: 'RH',
  heads: [
    // Current gamer — a max-forgiveness 10.5° head
    s('Max A 10.5° (gamer)', 'max', 9, [101.0, 146.0, 1.45, 238.0, 256.0, 3050, 14.0, 1.2], [5.5, 17.0, 13.0, 540, 2.6], { isGamer: true }),
    // Low-spin
    s('Low-spin B 9°', 'low', 8, [104.5, 153.0, 1.46, 250.0, 272.0, 2550, 13.4, 2.1], [4.0, 18.5, 15.0, 620, 1.8]),
    s('Low-spin B 9° (rehit)', 'low', 6, [104.0, 151.0, 1.45, 249.0, 270.0, 2620, 12.8, 1.5], [5.8, 20.0, 16.0, 700, 1.6]),
    s('Low-spin B 9° + 70g S', 'low', 6, [102.0, 148.0, 1.45, 243.5, 263.0, 2480, 14.2, 1.8], [4.5, 15.0, 12.5, 560, 1.4]),
    s('Low-spin C 9°', 'low', 5, [102.5, 148.5, 1.45, 244.0, 262.5, 2620, 14.6, 0.9], [5.2, 13.0, 11.0, 610, 2.0]),
    // Mid / forgiving
    s('Mid D 10.5°', 'mid', 4, [103.5, 151.5, 1.46, 242.0, 258.0, 3200, 13.1, 1.4], [4.2, 10.0, 11.5, 560, 3.9]),
    s('Mid D 9° + 60g X', 'mid', 7, [101.5, 148.5, 1.46, 246.0, 266.0, 2780, 13.6, 0.6], [2.4, 10.5, 8.0, 520, 1.5]),
    // Max
    s('Max E 10.5°', 'max', 4, [104.0, 151.0, 1.45, 234.0, 250.5, 3900, 11.4, 0.8], [4.8, 15.5, 13.0, 600, 3.0]),
    // Mini
    s('Mini F 13.5° + 70g X', 'mini', 5, [102.5, 147.0, 1.43, 229.0, 243.0, 3650, 13.8, 0.4], [5.6, 16.0, 13.5, 900, 3.8]),
    // Other
    s('Prototype G + 65g X', 'unknown', 3, [100.5, 142.5, 1.42, 222.0, 238.0, 3300, 15.3, 0.5], [1.8, 12.0, 8.5, 780, 2.5]),
  ],
};

const r = analyzeFitting(fitting);

const pad = (x: string | number, w: number) => String(x).padEnd(w);
const padL = (x: string | number, w: number) => String(x).padStart(w);

console.log(`\n=== MEASURED FITTING: ${fitting.player} (${fitting.date}, ${fitting.source}) ===\n`);
console.log(
  pad('Head', 32) + padL('class', 7) + padL('n', 3) + padL('conf', 6) +
  padL('total', 7) + padL('eff', 7) + padL('spin', 6) + padL('spinFit', 8) + padL('control', 8) + padL('vsGamer', 9)
);
console.log('-'.repeat(95));
const row = (x: { tag: string; spinClass?: string; n: number; confidence: number; totalYds: number; efficiency: number; avg: { spin: number }; spinFit: number; control: number; vsGamer?: { total: number } }) =>
  console.log(
    pad(x.tag, 32) + padL(x.spinClass ?? '?', 7) + padL(x.n, 3) + padL(x.confidence, 6) +
    padL(x.totalYds, 7) + padL(x.efficiency, 7) + padL(Math.round(x.avg.spin), 6) +
    padL(x.spinFit, 8) + padL(x.control, 8) + padL(x.vsGamer ? (x.vsGamer.total >= 0 ? '+' : '') + x.vsGamer.total : '—', 9)
  );

if (r.gamer) row({ ...r.gamer });
console.log('-'.repeat(95));
[...r.scores].sort((a, b) => b.efficiency - a.efficiency).forEach(row);

const opt = optimalSpin(r.gamer?.avg.ballSpeed ?? 150);
console.log(`\nOptimal spin window @ gamer ball speed (${Math.round(r.gamer?.avg.ballSpeed ?? 0)} mph): ${opt.lo}–${opt.hi} rpm\n`);

console.log('=== WINNERS BY AXIS (confidence-weighted) ===');
console.log(`  Longest:        ${r.best.distance?.tag} (${r.best.distance?.totalYds} yds)`);
console.log(`  Most efficient: ${r.best.efficiency?.tag} (${r.best.efficiency?.efficiency} yds/mph)`);
console.log(`  Tightest:       ${r.best.control?.tag} (control ${r.best.control?.control})`);
console.log(`  Best spin-fit:  ${r.best.spinFit?.tag} (spinFit ${r.best.spinFit?.spinFit})`);

console.log('\n=== NARRATIVE ===');
r.narrative.forEach((n) => console.log('• ' + n));
console.log();
