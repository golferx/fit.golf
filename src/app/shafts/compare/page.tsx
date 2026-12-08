'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SpecTable } from '@/components/blocks/Tables';
import { track } from '@/lib/analytics';
import type { ShaftComparison } from '@/lib/shaftFitEngine';
import type { ShaftWeightClass } from '@/lib/shaftCatalog';

/**
 * What-if shaft comparator — current vs candidate, side by side:
 * spec deltas plus switch predictions derived from the same rules as the
 * fit engine.
 *
 * Deep-linkable: /shafts/compare?a={id}&aw={class}&b={id}&bw={class} so the
 * fit results can link straight into a comparison.
 */

/** Picker rows from /api/shaft-catalog. */
interface PickerShaft {
  id: string;
  brand: string;
  model: string;
  weightClasses: { weightClass: string; weightG: number }[];
}

function ComparePageInner() {
  const params = useSearchParams();
  const [families, setFamilies] = useState<PickerShaft[]>([]);
  const [aId, setAId] = useState(params.get('a') ?? '');
  const [aClass, setAClass] = useState(params.get('aw') ?? '');
  const [bId, setBId] = useState(params.get('b') ?? '');
  const [bClass, setBClass] = useState(params.get('bw') ?? '');
  const [comparison, setComparison] = useState<ShaftComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/shaft-catalog');
        const data = await res.json();
        if (Array.isArray(data.shafts)) setFamilies(data.shafts);
      } catch {
        setError('Could not load the shaft list.');
      }
    })();
  }, []);

  const ready = aId && aClass && bId && bClass;

  useEffect(() => {
    if (!ready) {
      setComparison(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/shaft-compare?a=${encodeURIComponent(aId)}&aw=${encodeURIComponent(aClass)}&b=${encodeURIComponent(bId)}&bw=${encodeURIComponent(bClass)}`
        );
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok || data.error) throw new Error(data.error ?? 'Comparison failed');
        setComparison(data.comparison as ShaftComparison);
        setError(null);
        track('shaft_compare_viewed', { a: aId, b: bId });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Comparison failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, aId, aClass, bId, bClass]);

  const name = (s: ShaftComparison['a']) => `${s.family.brand} ${s.family.model} ${s.weightClass.weightG} g`;

  return (
    <main className="fit-main">
      <p className="fit-meta">
        <Link href="/shafts">Shaft fitting</Link> › Compare
      </p>
      <h1 className="fit-title">Shaft comparison</h1>
      <p className="fit-lede">
        Two shafts&rsquo; published specs side by side, and what changes if you switch, from
        the same rules the shaft fit uses.
      </p>

      {error && <div className="fit-error" role="alert">{error}</div>}

      <div className="fit-fields">
        <ShaftPicker
          id="compare-a"
          label="Shaft A (for example, your current one)"
          families={families}
          familyId={aId} weightClass={aClass}
          onFamily={(v) => { setAId(v); setAClass(''); }}
          onClass={setAClass}
        />
        <ShaftPicker
          id="compare-b"
          label="Shaft B (the one you are considering)"
          families={families}
          familyId={bId} weightClass={bClass}
          onFamily={(v) => { setBId(v); setBClass(''); }}
          onClass={setBClass}
        />
      </div>

      {comparison && (
        <>
          <section className="fit-section">
            <h2 className="fit-subheading">Specs side by side</h2>
            <SpecTable
              label="Specs side by side"
              head={['Spec', `A: ${name(comparison.a)}`, `B: ${name(comparison.b)}`]}
              rows={[
                ['Weight', `${comparison.a.weightClass.weightG} g`, `${comparison.b.weightClass.weightG} g`],
                ['Torque', fmtDeg(comparison.a.weightClass.torque), fmtDeg(comparison.b.weightClass.torque)],
                ['Profile', profileLabel(comparison.a.weightClass), profileLabel(comparison.b.weightClass)],
                [
                  'Launch / spin',
                  `${comparison.a.weightClass.launchChar ?? '—'} / ${comparison.a.weightClass.spinChar ?? '—'}`,
                  `${comparison.b.weightClass.launchChar ?? '—'} / ${comparison.b.weightClass.spinChar ?? '—'}`,
                ],
                [
                  'Flex options',
                  comparison.a.weightClass.flexOptions.join(', '),
                  comparison.b.weightClass.flexOptions.join(', '),
                ],
              ]}
            />
          </section>

          <section className="fit-section">
            <h2 className="fit-subheading">If you switch from A to B</h2>
            <ul className="fit-reasons">
              {comparison.predictions.map((p, i) => (
                <li key={i}>{/[.!?)]$/.test(p.trim()) ? p : `${p}.`}</li>
              ))}
            </ul>
            <p className="fit-meta">
              These come from the same rules as the{' '}
              <Link href="/shafts">shaft fit</Link>, so the fit and the comparison
              can&rsquo;t disagree.
            </p>
          </section>
        </>
      )}

      <p className="fit-meta">
        <Link href="/shafts">Back to the shaft fit</Link>
      </p>
    </main>
  );
}

export default function ComparePage() {
  return (
    <Suspense
      fallback={
        <main className="fit-main">
          <p className="fit-meta">Loading the comparison.</p>
        </main>
      }
    >
      <ComparePageInner />
    </Suspense>
  );
}

function ShaftPicker({
  id, label, families, familyId, weightClass, onFamily, onClass,
}: {
  id: string;
  label: string;
  families: PickerShaft[];
  familyId: string;
  weightClass: string;
  onFamily: (v: string) => void;
  onClass: (v: string) => void;
}) {
  const fam = families.find((f) => f.id === familyId);
  return (
    <div className="fit-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={familyId} onChange={(e) => onFamily(e.target.value)}>
        <option value="">Choose a shaft…</option>
        {families.map((f) => (
          <option key={f.id} value={f.id}>{f.brand} {f.model}</option>
        ))}
      </select>
      {fam && (
        <select aria-label={`${label}: weight`} value={weightClass} onChange={(e) => onClass(e.target.value)}>
          <option value="">Weight…</option>
          {fam.weightClasses.map((wc) => (
            <option key={wc.weightClass} value={wc.weightClass}>
              {wc.weightG} g
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function fmtDeg(v?: number): string {
  return v === undefined ? '—' : `${v}°`;
}
function profileLabel(wc: ShaftWeightClass): string {
  if (wc.tipStiffness || wc.kickPoint) {
    return [wc.tipStiffness && `${wc.tipStiffness} tip`, wc.kickPoint && `${wc.kickPoint} kick`]
      .filter(Boolean)
      .join(', ');
  }
  return wc.bendProfileDescription ?? '—';
}
