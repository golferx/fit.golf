'use client';
import { useState, useMemo } from 'react';
import { calculateOptimalLoft } from '@/lib/fittingEngine';
import { track } from '@/lib/analytics';

const ATTACK_ANGLES = [
  { value: -5, label: 'Steeply down (-5°)', desc: 'Hitting down sharply on the driver — usually an outside-in, steep swing; adds spin' },
  { value: -2, label: 'Slightly down (-2°)', desc: 'Hitting down moderately — the most common amateur pattern' },
  { value: 0, label: 'Level (0°)', desc: 'Sweeping the ball off the tee with no descent or ascent' },
  { value: 2, label: 'Slightly up (+2°)', desc: 'Catching the ball on the way up — the textbook driver delivery' },
  { value: 5, label: 'Strongly up (+5°)', desc: 'Strong upswing with the ball teed high, for launch' },
];

/**
 * Interactive driver-loft calculator. Surfaces the same `calculateOptimalLoft`
 * function the main fitting engine uses, but unwrapped from the full intake
 * flow so it's accessible as a standalone tool. SEO target: "driver loft
 * calculator", "what loft driver should I use", "loft for X mph swing speed".
 */
export default function LoftCalculator() {
  const [swingSpeed, setSwingSpeed] = useState<string>('95');
  const [attackAngle, setAttackAngle] = useState<number>(0);
  const [backspin, setBackspin] = useState<string>('');

  const result = useMemo(() => {
    const speed = parseFloat(swingSpeed);
    if (!Number.isFinite(speed) || speed < 40 || speed > 140) return null;
    const spinRpm = backspin ? parseFloat(backspin) : 0;
    const loft = calculateOptimalLoft({ speedMph: speed, aoaDeg: attackAngle, spinRpm });
    return { loft, speed };
  }, [swingSpeed, attackAngle, backspin]);

  const fireFullFittingClick = () => {
    track('guide_cta_clicked', {
      guide: 'driver-loft-calculator',
      destination: 'fitting',
    });
  };

  return (
    <div className="loft-calc">
      <div className="loft-calc-inputs">
        <div className="loft-calc-field">
          <label htmlFor="lc-speed" className="form-label">
            Club Head Speed <span>— mph</span>
          </label>
          <input
            id="lc-speed"
            type="number"
            className="form-input"
            placeholder="e.g. 95"
            value={swingSpeed}
            onChange={(e) => setSwingSpeed(e.target.value)}
            min={40}
            max={140}
            step={1}
            name="loft_calc_speed"
            data-track-form="loft-calculator"
          />
        </div>

        <div className="loft-calc-field">
          <label className="form-label">Attack Angle</label>
          <select
            className="form-input"
            value={attackAngle}
            onChange={(e) => setAttackAngle(parseFloat(e.target.value))}
            name="loft_calc_attack_angle"
            data-track-form="loft-calculator"
          >
            {ATTACK_ANGLES.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
          <div className="loft-calc-hint">
            {ATTACK_ANGLES.find((a) => a.value === attackAngle)?.desc}
          </div>
        </div>

        <div className="loft-calc-field">
          <label htmlFor="lc-spin" className="form-label">
            Backspin <span>— rpm (optional)</span>
          </label>
          <input
            id="lc-spin"
            type="number"
            className="form-input"
            placeholder="e.g. 2400"
            value={backspin}
            onChange={(e) => setBackspin(e.target.value)}
            min={500}
            max={6000}
            step={100}
            name="loft_calc_backspin"
            data-track-form="loft-calculator"
          />
          <div className="loft-calc-hint">
            Skip if you don&apos;t know — we&apos;ll use a typical value for your speed.
          </div>
        </div>
      </div>

      {result && (
        <div className="loft-calc-result">
          <div className="loft-calc-result-eyebrow">Recommended Loft</div>
          <div className="loft-calc-result-value">{result.loft}°</div>
          <div className="loft-calc-result-detail">
            For a {result.speed} mph swing with{' '}
            {ATTACK_ANGLES.find((a) => a.value === attackAngle)?.label.toLowerCase()} delivery,
            we recommend a static driver loft of <strong>{result.loft}°</strong>.
            {backspin && parseFloat(backspin) > 0 && ` Backspin of ${backspin} rpm has been factored in.`}
          </div>

          <div className="loft-calc-cta">
            <div>
              <strong>Want the full fitting?</strong>
              <div className="loft-calc-cta-sub">
                Get matched to specific 2026 driver heads, shafts, and golf balls — free, no email
                required.
              </div>
            </div>
            <a href="/" className="affiliate-btn" onClick={fireFullFittingClick}>
              Start Free Fitting →
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
