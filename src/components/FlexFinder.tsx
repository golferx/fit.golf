'use client';
import { useState, useMemo } from 'react';
import { speedToFlex, targetWeightWindow } from '@/lib/fittingEngine';
import { track } from '@/lib/analytics';

const FLEX_FRIENDLY: Record<string, string> = {
  'X-Stiff': 'X-Stiff',
  'Stiff': 'Stiff',
  'Regular': 'Regular',
  'Senior': 'Senior',
  'Ladies': 'Ladies',
};

/**
 * Interactive "what flex should I play?" finder. Uses the same `speedToFlex`
 * and shaft weight window (`targetWeightWindow`, moderate tempo) as the
 * driver fit and the shaft tool, so the answer here matches theirs.
 */
export default function FlexFinder() {
  const [speed, setSpeed] = useState('95');

  const result = useMemo(() => {
    const mph = parseFloat(speed);
    if (!Number.isFinite(mph) || mph < 40 || mph > 140) return null;
    const flex = speedToFlex(mph);
    const window = targetWeightWindow(mph, 'moderate');
    return { mph, flex, weightMin: window.lo, weightMax: window.hi };
  }, [speed]);

  return (
    <div className="loft-calc">
      <div className="loft-calc-inputs">
        <div className="loft-calc-field">
          <label htmlFor="ff-speed" className="form-label">
            Club Head Speed <span>— mph</span>
          </label>
          <input
            id="ff-speed"
            type="number"
            className="form-input"
            placeholder="e.g. 95"
            value={speed}
            onChange={(e) => setSpeed(e.target.value)}
            min={40}
            max={140}
            step={1}
            name="flex_finder_speed"
            data-track-form="flex-finder"
          />
        </div>
      </div>

      {result && (
        <div className="loft-calc-result">
          <div className="loft-calc-result-eyebrow">Recommended Flex</div>
          <div className="loft-calc-result-value">{FLEX_FRIENDLY[result.flex] ?? result.flex}</div>
          <div className="loft-calc-result-detail">
            At {result.mph} mph, you should be looking at <strong>{result.flex} flex</strong>{' '}
            shafts
            {result.weightMin && result.weightMax
              ? ` in the ${result.weightMin}–${result.weightMax}g weight range`
              : ''}.
            {result.mph >= 95 && result.mph < 105 && (
              <>
                {' '}You&apos;re close to the Stiff/X-Stiff boundary — tempo and transition matter
                here. Smooth tempos can play one flex lower than the speed alone suggests.
              </>
            )}
          </div>

          <div className="loft-calc-cta">
            <div>
              <strong>Want the right shaft model?</strong>
              <div className="loft-calc-cta-sub">
                Flex is only half the answer. Tempo, launch profile, and torque matter just as
                much. Our full fitting picks specific aftermarket shaft models — free.
              </div>
            </div>
            <a
              href="/"
              className="affiliate-btn"
              onClick={() =>
                track('guide_cta_clicked', { guide: 'flex-finder', destination: 'fitting' })
              }
            >
              Start Free Fitting →
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
