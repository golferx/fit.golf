'use client';
import { track } from '@/lib/analytics';

interface Props {
  brandPref: string;
  shaftPref: string;
  onBrandChange: (v: string) => void;
  onShaftChange: (v: string) => void;
  /** Used for analytics — distinguishes 'numbers' / 'manual' / 'upload' */
  formName?: string;
}

/**
 * Two opt-in preference questions used in every intake flow:
 *
 *   1. Brand preference — drives the #1 head pick via the engine's
 *      brand-preference branch. Positions #2 and #3 remain
 *      brand-agnostic so users still see alternative recommendations.
 *
 *   2. Shaft type preference — aftermarket-only suppresses every
 *      stock-shaft surface (HeadCard pill, expanded detail, share
 *      email). Stock / no-preference render unchanged.
 *
 * Both fields default to "no_preference" so users can submit a
 * fitting without ever touching them.
 */

const BRANDS = [
  { value: 'no_preference', label: 'No preference' },
  { value: 'TaylorMade', label: 'TaylorMade' },
  { value: 'Callaway', label: 'Callaway' },
  { value: 'Ping', label: 'Ping' },
  { value: 'Cobra', label: 'Cobra' },
  { value: 'Titleist', label: 'Titleist' },
  { value: 'other', label: 'Other / Not listed' },
];

const SHAFTS = [
  { value: 'no_preference', label: 'No preference', sub: 'Show both stock & aftermarket' },
  { value: 'stock', label: 'Stock shafts', sub: 'Included with the head — no upcharge' },
  { value: 'aftermarket', label: 'Aftermarket', sub: 'Hide stock options' },
];

export default function PreferenceQuestions({
  brandPref,
  shaftPref,
  onBrandChange,
  onShaftChange,
  formName,
}: Props) {
  const handleBrand = (v: string) => {
    onBrandChange(v);
    track('brand_preference_selected', { brand: v, form: formName ?? 'unspecified' });
    if (v === 'other') {
      track('brand_preference_other_selected', { form: formName ?? 'unspecified' });
    }
  };
  const handleShaft = (v: string) => {
    onShaftChange(v);
    track('shaft_preference_selected', { preference: v, form: formName ?? 'unspecified' });
  };

  return (
    <>
      <div>
        <label className="form-label">Preferred brand</label>
        <div className="pref-pills" role="radiogroup" aria-label="Brand preference">
          {BRANDS.map((b) => (
            <button
              key={b.value}
              type="button"
              role="radio"
              aria-checked={brandPref === b.value}
              className={`pref-pill${brandPref === b.value ? ' active' : ''}`}
              onClick={() => handleBrand(b.value)}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className="form-hint">
          We&apos;ll put your preferred brand at the top of your recommendations. Positions 2 and 3
          stay brand-agnostic so you can compare.
        </div>
      </div>

      <div>
        <label className="form-label">Shaft type</label>
        <div className="pref-pills" role="radiogroup" aria-label="Shaft type preference">
          {SHAFTS.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={shaftPref === s.value}
              className={`pref-pill pref-pill-stacked${shaftPref === s.value ? ' active' : ''}`}
              onClick={() => handleShaft(s.value)}
            >
              <span className="pref-pill-label">{s.label}</span>
              <span className="pref-pill-sub">{s.sub}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
