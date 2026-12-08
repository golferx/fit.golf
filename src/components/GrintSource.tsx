'use client';

import { useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics';
import { takeDraft, type DraftValues } from '@/lib/formDraft';
import type { GrintMe, GrintRow, GrintStat } from '@/lib/grintPanel';

/**
 * The Grint on the intake forms: the connect card, the round trip back to
 * the same form, and the "The Grint connected" panel that lists what came in
 * and where it went.
 */

type Status = 'checking' | 'none' | 'connected';

/**
 * Loads the connection once. On the way back from The Grint (?grint= in the
 * URL) it first restores the form's draft, so answers typed before
 * connecting win over Grint values, then tidies the URL.
 */
export function useGrint(opts: {
  draftKey: string;
  onRestore: (draft: DraftValues) => void;
  onConnected: (me: GrintMe, draft: DraftValues | null) => void;
}) {
  const [status, setStatus] = useState<Status>('checking');
  const [error, setError] = useState<string | null>(null);
  const [cameBack, setCameBack] = useState(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  // Read the return and the draft once, even when React runs effects twice.
  const started = useRef(false);
  const draft = useRef<DraftValues | null>(null);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      const url = new URL(window.location.href);
      const back = url.searchParams.get('grint');
      if (back) {
        draft.current = takeDraft(optsRef.current.draftKey);
        if (draft.current) optsRef.current.onRestore(draft.current);
        if (back === 'connected') setCameBack(true);
        if (back === 'error') {
          setError(
            url.searchParams.get('grint_error') === 'access_denied'
              ? 'The Grint sign-in was cancelled, so nothing was connected.'
              : "We couldn't connect to The Grint. Try again."
          );
        }
        url.searchParams.delete('grint');
        url.searchParams.delete('grint_error');
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      }
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/grint/me');
        const me = (await res.json()) as GrintMe;
        if (cancelled) return;
        if (!me?.connected || !me.prefill) {
          setStatus('none');
          return;
        }
        optsRef.current.onConnected(me, draft.current);
        setStatus('connected');
      } catch {
        if (!cancelled) setStatus('none');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function disconnect(source: string) {
    try {
      await fetch('/api/auth/grint/disconnect', { method: 'POST' });
    } catch {
      // The tokens expire on their own; the form simply stops using them.
    }
    setStatus('none');
    setError(null);
    track('grint_disconnected', { source });
  }

  return { status, error, cameBack, disconnect };
}

/** The connect card. `onLeave` saves the form before the browser leaves. */
export function GrintConnect({
  returnTo,
  source,
  onLeave,
  error,
}: {
  returnTo: string;
  source: string;
  onLeave: () => void;
  error: string | null;
}) {
  return (
    <>
      <a
        className="u-source u-source-grint"
        href={`/api/auth/grint/start?return_to=${encodeURIComponent(returnTo)}`}
        onClick={() => {
          onLeave();
          track('grint_connect_link_clicked', { source });
        }}
      >
        <span className="u-source-txt">
          <strong>The Grint user?</strong>
          <span>Connect your account to prefill your handicap, bag, and shot stats</span>
        </span>
      </a>
      {error && <div className="u-msg" role="alert">{error}</div>}
    </>
  );
}

function Rows({ rows }: { rows: { key?: string; label: string; value: string; use?: string }[] }) {
  return (
    <dl className="grint-rows">
      {rows.map((r) => (
        <div className="grint-row" key={r.key ?? r.label}>
          <dt>{r.label}</dt>
          <dd>
            {r.value}
            {r.use && <span className="grint-use">{r.use}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The connected panel: each value from The Grint and what it did. */
export function GrintConnected({
  rows,
  rounds,
  effect,
  onDisconnect,
}: {
  rows: GrintRow[];
  /** Driver fit only: the round stats behind the ranking nudge. */
  rounds?: { heading: string; stats: GrintStat[] } | null;
  effect?: string[];
  onDisconnect: () => void;
}) {
  return (
    <div className="u-source u-source-grint is-on grint-panel">
      <div className="grint-head">
        <strong>The Grint connected</strong>
        <button type="button" className="u-exact" onClick={onDisconnect}>
          Disconnect
        </button>
      </div>
      {rows.length > 0 ? (
        <>
          <p className="grint-note">From The Grint. Anything filled in stays editable below.</p>
          <Rows rows={rows} />
        </>
      ) : (
        <p className="grint-note">Your account on The Grint has nothing this form can use yet.</p>
      )}
      {rounds && (
        <div className="grint-rounds">
          <p className="grint-note">
            <strong>{rounds.heading}</strong>, used in the driver ranking
          </p>
          <Rows rows={rounds.stats} />
          {effect && effect.length > 0 && (
            <ul className="grint-effect">
              {effect.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          <p className="grint-note">
            A small, capped nudge: your swing numbers still decide the fit. These stats also go into
            the written explanation.
          </p>
        </div>
      )}
    </div>
  );
}

/** Shown while the connection loads on the way back from The Grint. */
export function GrintLoading() {
  return (
    <div className="u-source u-source-grint is-on" aria-busy="true">
      <span>Loading what came from The Grint …</span>
    </div>
  );
}
