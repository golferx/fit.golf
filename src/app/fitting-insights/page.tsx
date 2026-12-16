import type { Metadata } from 'next';
import Link from 'next/link';
import { isOwnerRequest } from '@/lib/ownerAuth';
import { getAllObservations, aggregateLearning } from '@/lib/fittingObservations';
import { optimalSpin, optimalLaunch } from '@/lib/measuredFit';
import FittingAnalyzePanel from './FittingAnalyzePanel';
import OwnerSignIn from './OwnerSignIn';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Fitting insights — fit.golf' },
  robots: { index: false, follow: false },
};

/**
 * Owner-only view of the learning loop. Shows how many real fittings
 * have accumulated, the confidence-weighted correction they imply, and exactly
 * how that shifts the optimal spin/launch window vs the seed model. A human
 * stays in the loop: the numbers are visible before they quietly steer advice.
 * Owner-gated (src/lib/ownerAuth.ts) — never exposes the (anonymised) log to
 * anyone else.
 */
const SPEEDS = [140, 150, 160, 170];

export default async function FittingInsightsPage() {
  const isOwner = await isOwnerRequest();

  return (
    <div className="wiki-page">
      <div className="wiki-container" style={{ maxWidth: 820 }}>
        <div className="wiki-crumbs">
          <Link href="/">fit.golf</Link> &rsaquo; Fitting insights
        </div>
        <h1 className="wiki-h1">Fitting insights</h1>

        {!isOwner ? (
          <>
            <p className="wiki-lead">
              This page is for site maintainers. Enter the owner key to view what the fitting
              data is learning.
            </p>
            <OwnerSignIn />
          </>
        ) : (
          <OwnerView />
        )}
      </div>
    </div>
  );
}

async function OwnerView() {
  const observations = await getAllObservations();
  const learned = aggregateLearning(observations);
  const active = learned.confidence > 0 && learned.nOptima > 0;

  // Newest first, small preview.
  const recent = [...observations].reverse().slice(0, 25);

  return (
    <>
      <p className="wiki-lead">
        Every consented fitting sharpens the optimal-window model. Corrections apply as{' '}
        <em>offset × confidence</em>, so early data barely moves the window and a mature dataset
        moves it fully. Nothing here identifies a player — sessions are anonymous by construction.
      </p>

      <table className="wiki-table" style={{ maxWidth: 460 }}>
        <tbody>
          <tr><td className="wiki-field-label">Fittings logged</td><td>{learned.nObservations}</td></tr>
          <tr><td className="wiki-field-label">Usable data points (≥2 heads)</td><td>{learned.nOptima}</td></tr>
          <tr><td className="wiki-field-label">Spin correction</td><td>{learned.spinOffset >= 0 ? '+' : ''}{learned.spinOffset} rpm</td></tr>
          <tr><td className="wiki-field-label">Launch correction</td><td>{learned.launchOffset >= 0 ? '+' : ''}{learned.launchOffset}°</td></tr>
          <tr><td className="wiki-field-label">Confidence</td><td>{Math.round(learned.confidence * 100)}%</td></tr>
          <tr>
            <td className="wiki-field-label">Heads by club type</td>
            <td>
              {Object.keys(learned.byClubClass ?? {}).length === 0
                ? '—'
                : Object.entries(learned.byClubClass)
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(' · ')}
            </td>
          </tr>
        </tbody>
      </table>

      <h2 className="wiki-h2">Optimal window: seed model vs learned</h2>
      {!active ? (
        <p className="wiki-section-intro">
          No usable fittings yet — the model is running on its seed heuristics. Once consented
          imports comparing two or more heads start landing, the learned column will diverge from the seed.
        </p>
      ) : (
        <table className="wiki-table">
          <thead>
            <tr>
              <th>Ball speed</th>
              <th>Spin (seed)</th>
              <th>Spin (learned)</th>
              <th>Launch (seed)</th>
              <th>Launch (learned)</th>
            </tr>
          </thead>
          <tbody>
            {SPEEDS.map((bs) => {
              const s0 = optimalSpin(bs, 0).mid;
              const s1 = optimalSpin(bs, 0, learned).mid;
              const l0 = optimalLaunch(bs, 0).mid;
              const l1 = optimalLaunch(bs, 0, learned).mid;
              return (
                <tr key={bs}>
                  <td className="wiki-field-label">{bs} mph</td>
                  <td>{s0}</td>
                  <td>{s1}{s1 !== s0 ? <span className="wiki-dim"> ({s1 > s0 ? '+' : ''}{s1 - s0})</span> : null}</td>
                  <td>{l0}°</td>
                  <td>{l1}°{l1 !== l0 ? <span className="wiki-dim"> ({l1 > l0 ? '+' : ''}{(l1 - l0).toFixed(1)})</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h2 className="wiki-h2">Per club type</h2>
      <p className="wiki-section-intro">
        Each class learns against its own target — the driver distance model, or the approach
        (green-holding) windows for woods, hybrids, and irons. Confidence scales how much of each
        correction is applied. Wedges are recorded but have no model yet.
      </p>
      {Object.keys(learned.byClass ?? {}).length === 0 ? (
        <p className="wiki-section-intro">No class has enough data (≥2 heads in a fitting) yet.</p>
      ) : (
        <table className="wiki-table">
          <thead><tr><th>Club type</th><th>Fittings</th><th>Confidence</th><th>Spin offset</th><th>Launch offset</th></tr></thead>
          <tbody>
            {Object.entries(learned.byClass).map(([cc, cp]) => cp && (
              <tr key={cc}>
                <td className="wiki-field-label">{cc}</td>
                <td>{cp.n}</td>
                <td>{Math.round(cp.confidence * 100)}%</td>
                <td>{cp.spinOffset >= 0 ? '+' : ''}{cp.spinOffset} rpm</td>
                <td>{cp.launchOffset >= 0 ? '+' : ''}{cp.launchOffset}°</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 className="wiki-h2">Driver by swing-speed band</h2>
      {Object.keys(learned.bySpeedBand ?? {}).length === 0 ? (
        <p className="wiki-section-intro">Not enough driver data to segment by speed band yet.</p>
      ) : (
        <table className="wiki-table">
          <thead><tr><th>Speed band</th><th>Fittings</th><th>Confidence</th><th>Spin offset</th><th>Launch offset</th></tr></thead>
          <tbody>
            {Object.entries(learned.bySpeedBand).map(([band, bp]) => (
              <tr key={band}>
                <td className="wiki-field-label">{band}</td>
                <td>{bp.n}</td>
                <td>{Math.round(bp.confidence * 100)}%</td>
                <td>{bp.spinOffset >= 0 ? '+' : ''}{bp.spinOffset} rpm</td>
                <td>{bp.launchOffset >= 0 ? '+' : ''}{bp.launchOffset}°</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 className="wiki-h2">Shaft length vs consistency</h2>
      <p className="wiki-section-intro">
        Mean shot dispersion (standard deviation) by playing length — lower is tighter. This is how
        the &ldquo;shorter shaft, more stable&rdquo; pattern becomes learnable as data accrues.
      </p>
      {Object.keys(learned.lengthConsistency?.byBucket ?? {}).length === 0 ? (
        <p className="wiki-section-intro">No fittings with both length and dispersion recorded yet.</p>
      ) : (
        <table className="wiki-table" style={{ maxWidth: 480 }}>
          <thead><tr><th>Length</th><th>Sessions</th><th>Spin SD</th><th>Carry SD</th></tr></thead>
          <tbody>
            {(['short', 'standard', 'long'] as const).map((b) => {
              const v = learned.lengthConsistency.byBucket[b];
              if (!v) return null;
              const label = b === 'short' ? 'Short (< 45")' : b === 'standard' ? 'Standard (45–45.75")' : 'Long (> 45.75")';
              return (
                <tr key={b}>
                  <td className="wiki-field-label">{label}</td>
                  <td>{v.n}</td>
                  <td>{v.spinSd} rpm</td>
                  <td>{v.carrySd} yd</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h2 className="wiki-h2">What gets chosen</h2>
      {learned.selection.n === 0 ? (
        <p className="wiki-section-intro">No fittings with a recorded selection yet.</p>
      ) : (
        <p className="wiki-section-intro">
          Across {learned.selection.n} fitting{learned.selection.n === 1 ? '' : 's'} with a recorded pick, the
          chosen head averaged{' '}
          <strong>{learned.selection.spinVsField >= 0 ? '+' : ''}{learned.selection.spinVsField} rpm</strong> spin,{' '}
          <strong>{learned.selection.launchVsField >= 0 ? '+' : ''}{learned.selection.launchVsField}°</strong> launch, and{' '}
          <strong>{learned.selection.lengthVsFieldIn >= 0 ? '+' : ''}{learned.selection.lengthVsFieldIn}&Prime;</strong> length{' '}
          versus the field it beat. Performance traits only — never brand, to keep picks neutral.
        </p>
      )}

      <FittingAnalyzePanel />

      <h2 className="wiki-h2">Recent fittings ({observations.length})</h2>
      {recent.length === 0 ? (
        <p className="wiki-section-intro">No fittings logged yet.</p>
      ) : (
        <table className="wiki-table">
          <thead>
            <tr><th>When</th><th>Source</th><th>Heads</th><th>Winner (best yds/mph)</th></tr>
          </thead>
          <tbody>
            {recent.map((o) => {
              const heads = o.heads.filter((h) => h.avg?.ballSpeed > 0 && h.avg?.total > 0);
              const winner = heads.length
                ? heads.reduce((a, b) => (b.avg.total / b.avg.ballSpeed > a.avg.total / a.avg.ballSpeed ? b : a))
                : undefined;
              return (
                <tr key={o.seq}>
                  <td className="wiki-field-label">{o.at.slice(0, 10)}</td>
                  <td>{o.source}{o.provider ? ` · ${o.provider}` : ''}</td>
                  <td>{o.heads.length}</td>
                  <td>
                    {winner
                      ? `${winner.tag} — ${Math.round(winner.avg.total)} yd, ${Math.round(winner.avg.spin)} spin, ${winner.avg.launchAngle.toFixed(1)}° launch`
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
