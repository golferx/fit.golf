'use client';

import { useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics';
import type { LMPrefill, LMSession } from '@/lib/lmImport';

/**
 * One import path for everything that can hold several sessions: a TrackMan
 * link (LmLinkInput) and a Foresight CSV file (the tools' upload buttons). A
 * single session fills the form at once; several show a picker. Each tool
 * passes `onApply`, which maps the prefill onto its own fields.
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

const CSV_TYPES = ['text/csv', 'application/csv', 'text/comma-separated-values'];
/** Windows reports a CSV as an Excel file and some phones report no type, so
 *  the name counts too. */
export const isCsvFile = (f: File) => CSV_TYPES.includes(f.type) || /\.csv$/i.test(f.name);
/** For a file input's `accept`, next to the types a tool already takes. */
export const CSV_ACCEPT = '.csv,text/csv';

interface Options {
  onApply: (p: LMPrefill) => void;
  tool: string;
  /** The tool's ConsentCheckbox state. Nothing is contributed until it is true. */
  consent: boolean;
}

export function useLmImport({ onApply, tool, consent }: Options) {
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

  /** Returns true when the form was filled (or a session picker is showing). */
  async function run(from: { url: string } | { file: File }): Promise<boolean> {
    if (busy) return false;
    const isFile = 'file' in from;
    setBusy(true);
    setMsg(null);
    setErr(false);
    setSessions(null);
    try {
      if (isFile && from.file.size > 1_000_000) throw new Error('That file is over 1 MB. Export one session at a time.');
      const r = await fetch('/api/lm-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isFile ? { csv: await from.file.text() } : { url: from.url }),
      });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error ?? (isFile ? 'Could not read that file.' : 'Could not read that link.'));
      track(isFile ? 'lm_file_import' : 'lm_link_import', { tool, provider: d.provider, sessions: d.sessions?.length ?? 0 });
      setImportId(typeof d.importId === 'string' ? d.importId : undefined);
      if (d.multi) {
        setSessions(d.sessions);
        setMsg(`That ${d.providerLabel} ${isFile ? 'file' : 'report'} has ${d.sessions.length} sessions — pick your swing:`);
      } else if (d.prefill) {
        onApply(d.prefill);
        const out = d.sessions?.[0]?.leftOut as number | undefined;
        setMsg(
          `Imported from ${d.providerLabel}${d.prefill.sessionLabel ? ` (${d.prefill.sessionLabel})` : ''} — filled below; adjust anything.` +
            (out ? ` ${leftOutText(out)}` : '')
        );
      } else {
        throw new Error('No usable launch numbers in that report.');
      }
      return true;
    } catch (e) {
      setErr(true);
      setMsg(e instanceof Error ? e.message : 'Could not read that report.');
      return false;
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
  }

  return { busy, msg, err, sessions, importId, run, choose };
}

const leftOutText = (n: number) => `${n} shot${n === 1 ? '' : 's'} left out as ${n === 1 ? 'a misread or mishit' : 'misreads or mishits'}.`;

/** What the import said, and the session picker when there are several. */
export function LmImportResult({ lm }: { lm: ReturnType<typeof useLmImport> }) {
  const { msg, err, sessions, importId, choose } = lm;
  return (
    <>
      {/* data-private: the message can quote a session label (masked in recordings) */}
      {msg && <div className={`lm-link-msg${err ? ' lm-link-err' : ''}`} role="status" data-private>{msg}</div>}
      {sessions && importId && (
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
                {s.leftOut ? <span className="lm-session-meta">{leftOutText(s.leftOut)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
