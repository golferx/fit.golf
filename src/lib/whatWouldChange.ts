/**
 * "What would change the answer": the nearest inputs that would move a driver
 * fit, read from the engine's own rules (attack angle, the shaft speed bands,
 * tempo, spin, slice bias, descent). Client-safe: rules only, no catalogs.
 */
import {
  getLaunchTargets,
  getSpinTargets,
  getDescentTargets,
  targetWeightWindow,
  getEffectiveFlex,
  deriveTempo,
  resolveAttackAngle,
  SHAFT_SPEED_EDGES,
} from './fittingEngine';
import type { Recommendation, SwingProfile } from './types';

const NEAR_MPH = 5;

const rpm = (n: number) => n.toLocaleString('en-US');
const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : n > 0 ? `+${n}` : '0');

export function whatWouldChange(profile: SwingProfile, rec: Pick<Recommendation, 'spinCat' | 'needsDraw' | 'aoa'>): string[] {
  const out: string[] = [];
  const speed = profile.clubSpeedMph;
  const tempo = deriveTempo(profile);
  const aoa = rec.aoa ?? (() => { const r = resolveAttackAngle(profile); return { degUsed: r.deg, source: r.source }; })();
  const spin = getSpinTargets(aoa.degUsed);

  // Spin outside its window drives the head and shaft order.
  if (rec.spinCat === 'high') {
    out.push(`Spin at or under ${rpm(spin.hi)} rpm. Spin stops pushing the order toward low-spin heads and firm-tip shafts.`);
  } else if (rec.spinCat === 'low') {
    out.push(`Spin at or over ${rpm(spin.lo)} rpm. Spin stops pushing the order toward higher-spin heads and softer-tip shafts.`);
  }

  // Attack angle moves the launch and spin window.
  const up = +(aoa.degUsed + 2).toFixed(1);
  const l = getLaunchTargets(speed, up, 0, profile.ballSpeedMph), s = getSpinTargets(up);
  out.push(
    aoa.source === 'measured'
      ? `An attack angle 2° more upward (${signed(up)}°). The window moves to launch ${l.lo}–${l.hi}° and spin ${rpm(s.lo)}–${rpm(s.hi)} rpm.`
      : `A measured attack angle. ${signed(aoa.degUsed)}° is ${aoa.source === 'described' ? 'from your answer' : 'assumed'}; at ${signed(up)}° the window would be launch ${l.lo}–${l.hi}° and spin ${rpm(s.lo)}–${rpm(s.hi)} rpm.`
  );

  // The nearest shaft speed band edge (flex and weight step together).
  const edges: readonly number[] = SHAFT_SPEED_EDGES;
  const below = [...edges].reverse().find((e) => e <= speed);
  const above = edges.find((e) => e > speed);
  const flexNote = (from: number, to: number) => {
    const f = getEffectiveFlex(to, tempo);
    return f !== getEffectiveFlex(from, tempo) ? `, and flex to ${f}` : '';
  };
  if (below !== undefined && speed - below < NEAR_MPH) {
    const w = targetWeightWindow(below - 1, tempo);
    out.push(`Club speed under ${below} mph. The shaft window drops to ${w.lo}–${w.hi} g${flexNote(speed, below - 1)}.`);
  } else if (above !== undefined && above - speed <= NEAR_MPH) {
    const w = targetWeightWindow(above, tempo);
    out.push(`Club speed of ${above} mph or more. The shaft window moves up to ${w.lo}–${w.hi} g${flexNote(speed, above)}.`);
  }

  // Transition.
  if (tempo === 'aggressive') {
    const w = targetWeightWindow(speed, 'moderate');
    out.push(`A moderate transition. The shaft window moves down 5 g to ${w.lo}–${w.hi} g.`);
  } else {
    const w = targetWeightWindow(speed, 'aggressive');
    out.push(`An aggressive transition. The shaft window moves up 5 g to ${w.lo}–${w.hi} g.`);
  }

  // Slice bias.
  out.push(
    rec.needsDraw
      ? 'Straighter drives. Draw-biased heads lose the points your slice gives them.'
      : 'A slice. Draw-biased heads gain points.'
  );

  // Descent waits behind spin.
  const d = profile.landingAngleDeg;
  if (d && rec.spinCat !== 'ok') {
    const w = getDescentTargets(speed, profile.conditions);
    if (d > w.hi) out.push(`Spin inside its window with the same ${d}° descent. Descent would then decide: 0.5° less loft and firmer tips.`);
    else if (d < w.lo) out.push(`Spin inside its window with the same ${d}° descent. Descent would then decide: 0.5° more loft and softer tips.`);
  }

  return out;
}
