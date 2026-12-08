'use client';

import { useState } from 'react';

/**
 * Owner-only: paste a launch-monitor link → server analyzes it with the CURRENT
 * learned priors (driver) or the per-class green-holding windows (approach), and
 * shows the recommendation. This is where the learning loop becomes visible —
 * the priors the log has accumulated actually move the driver output.
 */
interface ApproachScore {
  tag: string; clubClass: string; carryYds: number; totalYds: number;
  landingAngleDeg?: number; fit: { score: number | null; descentInWindow: boolean | null };
  isGamer?: boolean; carryVsGamer?: number;
}
interface Result {
  mode: 'driver' | 'approach';
  dominant: string;
  readout: {
    narrative?: string[];
    recommended?: { tag: string };
    runners?: string[];
    scores?: ApproachScore[];
  };
  priorsApplied: { spinOffset: number; launchOffset: number; confidence: number; nOptima: number } | null;
  error?: string;
}

export default function FittingAnalyzePanel() {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  async function go() {
    if (!url.trim() || busy) return;
    setBusy(true); setErr(null); setRes(null);
    try {
      const r = await fetch('/api/fitting-analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? 'Analysis failed.');
      setRes(d);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      setBusy(false);
    }
  }

  const scores = res?.readout.scores ?? [];
  return (
    <section className="wiki-section">
      <h2 className="wiki-h2">Analyze a fitting</h2>
      <p className="wiki-section-intro">
        Paste a TrackMan link. Driver reports are scored with the loop’s current learned priors;
        wood/hybrid/iron reports are scored on green-holding (descent angle) against their class window.
      </p>
      <div className="lm-link-row">
        <input
          className="form-input lm-link-input" type="url" inputMode="url"
          placeholder="Paste a TrackMan report link"
          value={url} onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }}
          disabled={busy}
        />
        <button type="button" className="lm-link-btn" onClick={go} disabled={busy || !url.trim()}>
          {busy ? 'Analyzing…' : 'Analyze'}
        </button>
      </div>
      {err && <div className="lm-link-msg lm-link-err">{err}</div>}

      {res && (
        <div style={{ marginTop: 12 }}>
          <div className="wiki-dim" style={{ fontSize: 12, marginBottom: 6 }}>
            Mode: <strong>{res.mode}</strong> (dominant class: {res.dominant})
            {res.priorsApplied && (
              <> · priors applied: spin {res.priorsApplied.spinOffset >= 0 ? '+' : ''}{res.priorsApplied.spinOffset},
                launch {res.priorsApplied.launchOffset >= 0 ? '+' : ''}{res.priorsApplied.launchOffset},
                {Math.round(res.priorsApplied.confidence * 100)}% conf ({res.priorsApplied.nOptima} driver pts)</>
            )}
          </div>

          {(res.readout.narrative ?? []).map((line, i) => (
            <p key={i} className="wiki-section-intro" style={{ margin: '2px 0' }}>• {line}</p>
          ))}

          {scores.length > 0 && (
            <div className="wiki-table-scroll" style={{ marginTop: 8 }}>
              <table className="wiki-table">
                <thead>
                  <tr><th>Club</th><th>Class</th><th>Carry</th><th>vs gamer</th><th>Descent</th><th>Holds?</th></tr>
                </thead>
                <tbody>
                  {[...scores].sort((a, b) => b.carryYds - a.carryYds).map((s) => (
                    <tr key={s.tag} className={s.tag === res.readout.recommended?.tag ? 'wiki-row-unreviewed' : ''}>
                      <td className="wiki-field-label">{s.tag}{s.isGamer ? ' (gamer)' : ''}{s.tag === res.readout.recommended?.tag ? ' ★' : ''}</td>
                      <td>{s.clubClass}</td>
                      <td>{s.carryYds}</td>
                      <td>{s.carryVsGamer === undefined ? '—' : `${s.carryVsGamer >= 0 ? '+' : ''}${s.carryVsGamer}`}</td>
                      <td>{s.landingAngleDeg ?? '—'}°</td>
                      <td>{s.fit.descentInWindow === null ? '—' : s.fit.descentInWindow ? 'yes' : 'no'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
