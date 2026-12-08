'use client';

import { useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics';
import type { LMPrefill, LMSession } from '@/lib/lmImport';

/**
 * Paste a launch-monitor report LINK (TrackMan today) → same pre-fill as a PDF
 * upload, easier. Single-session links fill instantly; multi-session links show
 * a picker so the user chooses which swing. Shared across all three tools — each
 * passes `onApply`, which maps the prefill onto its own fields (same fields the
 * PDF path fills).
 */

type SessionResp = LMSession & { prefill: LMPrefill };

/** Contribute a multi-session shootout to the anonymised learning log, only
 *  after the user accepts the Privacy Policy / Terms. Sends just the import id:
 *  the server builds the record from its own copy of the report and stores no
 *  identity. Fire-and-forget. */
async function contributeObservation(importId: string): Promise<void> {
  try {
    await fetch('/api/fitting-observations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'user-link', consent: true, importId }),
    });
  } catch {
    /* fire-and-forget: a failed contribution must never break the user's flow */
  }
}

interface Props {
  onApply: (p: LMPrefill) => void;
  tool: string;
  /** The tool's ConsentCheckbox state. Nothing is contributed until it is true. */
  consent: boolean;
}

export default function LmLinkInput({ onApply, tool, consent }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const [sessions, setSessions] = useState<SessionResp[] | null>(null);
  const [importId, setImportId] = useState<string | undefined>(undefined);
  // Anonymised contribution waits for the Privacy Policy / Terms acceptance
  // (the tool's ConsentCheckbox, which sits below this input). A shootout
  // picked before the box is ticked is held here and sent once it is; if the
  // user never accepts, it is never sent.
  const pending = useRef<string | null>(null);

  useEffect(() => {
    if (!consent || !pending.current) return;
    const id = pending.current;
    pending.current = null;
    void contributeObservation(id);
  }, [consent]);

  async function go() {
    const u = url.trim();
    if (!u || busy) return;
    setBusy(true);
    setMsg(null);
    setErr(false);
    setSessions(null);
    try {
      const r = await fetch('/api/lm-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: u }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error ?? 'Could not read that link.');
      track('lm_link_import', { tool, provider: d.provider, sessions: d.sessions?.length ?? 0 });
      setImportId(typeof d.importId === 'string' ? d.importId : undefined);
      if (d.multi) {
        setSessions(d.sessions);
        setMsg(`That ${d.providerLabel} report has ${d.sessions.length} sessions — pick your swing:`);
      } else if (d.prefill) {
        onApply(d.prefill);
        setMsg(`Imported from ${d.providerLabel}${d.prefill.sessionLabel ? ` (${d.prefill.sessionLabel})` : ''} — filled below; adjust anything.`);
        setUrl('');
      } else {
        throw new Error('No usable launch numbers in that report.');
      }
    } catch (e) {
      setErr(true);
      setMsg(e instanceof Error ? e.message : 'Could not read that link.');
    } finally {
      setBusy(false);
    }
  }

  function choose(s: SessionResp) {
    // Contribute the WHOLE shootout (≥2 sessions) to the anonymised learning log
    // — only with consent, fire-and-forget, never blocks applying the pick.
    if (sessions && sessions.length >= 2 && importId) {
      if (consent) void contributeObservation(importId);
      else pending.current = importId;
    }
    onApply(s.prefill);
    setMsg(`Imported “${s.label}” — filled below; adjust anything.`);
    setSessions(null);
    setUrl('');
  }

  return (
    <div className="lm-link">
      <div className="lm-link-row">
        <input
          className="form-input lm-link-input"
          type="url"
          inputMode="url"
          placeholder="Or paste a TrackMan report link"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              go();
            }
          }}
          disabled={busy}
        />
        <button type="button" className="lm-link-btn" onClick={go} disabled={busy || !url.trim()}>
          {busy ? 'Reading…' : 'Import'}
        </button>
      </div>
      {/* data-private: the message can quote a session label (masked in recordings) */}
      {msg && <div className={`lm-link-msg${err ? ' lm-link-err' : ''}`} data-private>{msg}</div>}
      {sessions && sessions.length >= 2 && (
        <p className="lm-contrib-note">
          Once you accept the terms below, these numbers are added anonymised (no name or account) to
          help improve recommendations for the next golfer — see our{' '}
          <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
        </p>
      )}
      {sessions && (
        <ul className="lm-link-sessions">
          {sessions.map((s, i) => (
            <li key={i}>
              <button type="button" className="lm-session-pick" onClick={() => choose(s)}>
                <span className="lm-session-name" data-private>{s.label || `Session ${i + 1}`}</span>
                <span className="lm-session-meta">
                  {s.club ? <>{s.club} · </> : null}
                  {s.n} shots · {s.avg.clubSpeedMph ?? '—'} mph · {s.avg.spinRpm ?? '—'} spin ·{' '}
                  {s.avg.carryYds ?? '—'} yd carry
                  {/* Descent angle decides green-holding on a gap/approach fitting —
                      surfacing it here means you can spot a runner before importing. */}
                  {s.avg.landingAngleDeg !== undefined ? <> · {s.avg.landingAngleDeg}° descent</> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
