'use client';
import { useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import DriverStart, { type DriverEntry } from '@/components/DriverStart';
import UnifiedDriverIntake from '@/components/UnifiedDriverIntake';
import UnifiedBagIntake from '@/components/UnifiedBagIntake';
import BagResults from '@/components/BagResults';
import ProcessingState, { BAG_STEPS } from '@/components/ProcessingState';
import Results from '@/components/Results';
import { track, identifySession, getAttribution } from '@/lib/analytics';
import { getCohortKey } from '@/lib/crowd';
import type { SwingProfile, Recommendation, Rationale, Session, GrintSignals } from '@/lib/types';
import type { KnownCarries } from '@/lib/bagGapping';
import type { BagFitResponse } from '@/app/api/bag-fit/route';
import type { BagSession } from '@/app/api/bag-session/route';

/**
 * Top-level mode the user is in. 'choose' is the landing gate; 'driver' and
 * 'bag' render their unified intake → processing → results flows orchestrated
 * here; 'shaft' mounts the self-contained <ShaftTool> (its own stage machine).
 */
export type Mode = 'choose' | 'driver' | 'bag';
type AppState = 'start' | 'entry' | 'processing' | 'results';
type BagState = 'intake' | 'processing' | 'results';

// Anonymous session id for this visit (see src/lib/crowd.ts)
function createSession(): Session {
  return {
    id: Math.random().toString(36).slice(2, 10),
    timestamp: new Date().toISOString(),
    source: null,
    swingData: null,
    manualInputs: null,
    recommendations: null,
    location: null,
    // deviceType is resolved client-side after mount; default to 'desktop'
    deviceType: 'desktop',
  };
}

/** The fitting flows on the home page. The page (a server component) passes
 *  the mode from ?mode= (and the driver entry from ?entry=, used on the way
 *  back from The Grint) and the home content, so a deep link renders the
 *  right screen with no flash. */
export default function FitApp({
  initialMode,
  initialEntry,
  home,
}: {
  initialMode: Mode;
  initialEntry?: DriverEntry;
  home: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [appState, setAppState] = useState<AppState>(initialMode === 'driver' && initialEntry ? 'entry' : 'start');
  const [entry, setEntry] = useState<DriverEntry>(initialEntry ?? 'manual');
  const [bagState, setBagState] = useState<BagState>('intake');
  const [bagProcStep, setBagProcStep] = useState(1);
  const [procStep, setProcStep] = useState(1);
  const [profile, setProfile] = useState<SwingProfile | null>(null);
  const [bagResponse, setBagResponse] = useState<BagFitResponse | null>(null);
  const [bagError, setBagError] = useState<string | null>(null);
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null);
  const [rationale, setRationale] = useState<Rationale | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<Session>(createSession());
  /** Separate anonymous id for the bag flow. Generated fresh per visit so
   *  it doesn't collide with the driver session id (different KV namespace,
   *  different attribution lifecycle). Used as the Awin clickref2 on every
   *  bag-fit affiliate URL. */
  const bagSessionIdRef = useRef<string>(Math.random().toString(36).slice(2, 10));
  /** The profile the current bag fit ran with — kept so the results page's
   *  adjust-your-carries panel can re-run the fit without a fresh intake. */
  const bagProfileRef = useRef<SwingProfile | null>(null);

  // Resolve deviceType client-side after hydration
  useEffect(() => {
    sessionRef.current.deviceType = window.innerWidth < 640 ? 'mobile' : 'desktop';
  }, []);

  const handleBagProfile = useCallback(async (p: SwingProfile) => {
    bagProfileRef.current = p;
    setBagError(null);
    setBagState('processing');
    setBagProcStep(1);

    try {
      // Brief beats so the user can see the step pipeline; the AI rationale
      // call supplies most of the real wait.
      setBagProcStep(2);
      await sleep(250);
      setBagProcStep(3);
      await sleep(200);
      setBagProcStep(4);

      const res = await fetch('/api/bag-fit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: p }),
      });

      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(`Server error (${res.status}). Please try again.`);
      }
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Bag fit failed');

      setBagProcStep(5);
      await sleep(200);

      setBagResponse(data as BagFitResponse);
      setBagState('results');

      // Fire completion event from the success path (not from inside the
      // results component) so server-side failures don't false-positive a
      // completion. Mirrors how /api/recommend's fitting_completed fires.
      const bagData = data as BagFitResponse;
      const result = bagData.result;
      track('bag_fit_completed', {
        top_slot_type: result.topSlot.decision.primary,
        top_slot_fw_class: result.topSlot.decision.fwClass || 'n/a',
        num_secondary_slots: result.secondary.numSlots,
        long_iron_type: result.longIron.decision.type,
      });

      // Persist the bag session for analytics + later attribution. Best-
      // effort — failure here doesn't block the user from seeing results.
      const attribution = getAttribution();
      const bagSession: BagSession = {
        id: bagSessionIdRef.current,
        timestamp: new Date().toISOString(),
        // intake_source is already tracked in bag_fit_started; we restate
        // it here so the persisted session is self-contained.
        source: p.source === 'pdf' ? 'pdf' : 'manual',
        profile: p,
        result: bagData.result,
        rationale: bagData.rationale,
        deviceType: sessionRef.current.deviceType,
        utmSource: attribution?.utmSource ?? null,
        utmMedium: attribution?.utmMedium ?? null,
        utmCampaign: attribution?.utmCampaign ?? null,
        utmTerm: attribution?.utmTerm ?? null,
        utmContent: attribution?.utmContent ?? null,
        referrer: attribution?.referrer ?? null,
        referrerDomain: attribution?.referrerDomain ?? null,
        landingPath: attribution?.landingPath ?? null,
        isReturning: attribution?.isReturning ?? false,
      };
      fetch('/api/bag-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bagSession),
      }).catch(console.error);
    } catch (err) {
      console.error('Bag fit error:', err);
      const message = err instanceof Error ? err.message : 'Something went wrong.';
      track('bag_fit_failed', { reason: message.slice(0, 80) });
      setBagError(message);
      setBagState('intake');
    }
  }, []);

  /** Re-run the bag fit with updated player-reported carries. Silent
   *  refresh — no processing screen; the adjust panel shows its own busy
   *  state while the new picture loads in place. */
  const handleBagRefit = useCallback(async (knownCarries: KnownCarries | undefined) => {
    const base = bagProfileRef.current;
    if (!base) return;
    const updated: SwingProfile = { ...base, knownCarries };
    bagProfileRef.current = updated;
    const res = await fetch('/api/bag-fit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: updated }),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error ?? 'Bag refit failed');
    setBagResponse(data as BagFitResponse);
  }, []);

  const handleBagReset = useCallback(() => {
    setBagResponse(null);
    setBagError(null);
    setBagState('intake');
    // Rotate the bag session id so a fresh fit doesn't share Awin
    // attribution with the previous one. (The persisted session under the
    // old id stays in KV for 90 days regardless.)
    bagSessionIdRef.current = Math.random().toString(36).slice(2, 10);
  }, []);

  const handleModeReset = useCallback(() => {
    setMode('choose');
    setAppState('start');
    setBagState('intake');
    setBagResponse(null);
    setBagError(null);
    setProfile(null);
    setRecommendation(null);
    setRationale(null);
    setError(null);
  }, []);

  const handleProfile = useCallback(async (p: SwingProfile, grintSignals?: GrintSignals) => {
    setProfile(p);
    setError(null);
    setAppState('processing');
    setProcStep(1);

    // Update session ref (mutable, no re-render needed)
    const session = sessionRef.current;
    session.source = p.source;
    // The saved session never keeps a name read off an uploaded report: the
    // Privacy Policy promises we don't store it.
    session.swingData = { ...p, playerName: undefined };
    session.location = p.location ?? null;
    // Crowdsourcing: tag the cohort ("golfers like you") and mark this
    // fitting as contributing to the shared model (consent covers it).
    session.cohortKey = getCohortKey(p);
    session.contributed = true;

    // Identify the anonymous session in PostHog so events can be
    // joined into a single user journey (no PII — just our session ID)
    identifySession(session.id);
    track('fitting_started', {
      source: p.source,
      handicap: p.handicap ?? 'unknown',
      speed_band:
        p.clubSpeedMph >= 105 ? '105plus' :
        p.clubSpeedMph >= 97 ? '97-104' :
        p.clubSpeedMph >= 84 ? '84-96' : 'under84',
      has_current_driver: !!p.currentDriverId,
      needs_draw_bias: p.needsDrawBias,
      has_grint: grintSignals ? 1 : 0,
    });

    try {
      setProcStep(2);
      await sleep(300);
      setProcStep(3);

      const res = await fetch('/api/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: p, grintSignals, sessionId: session.id }),
      });

      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(`Server error (${res.status}). Please try again.`);
      }
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Recommendation failed');

      setProcStep(4);
      await sleep(200);
      setProcStep(5);
      await sleep(300);

      session.recommendations = data.recommendation;
      setRecommendation(data.recommendation);
      setRationale(data.rationale ?? null);
      setAppState('results');

      // Attach attribution + cohort signal captured on first page load
      // (sessionStorage). These are forwarded verbatim into the KV record
      // so sessions can be broken down by source/cohort in the admin export.
      const attribution = getAttribution();
      if (attribution) {
        session.utmSource = attribution.utmSource;
        session.utmMedium = attribution.utmMedium;
        session.utmCampaign = attribution.utmCampaign;
        session.utmTerm = attribution.utmTerm;
        session.utmContent = attribution.utmContent;
        session.referrer = attribution.referrer;
        session.referrerDomain = attribution.referrerDomain;
        session.landingPath = attribution.landingPath;
        session.isReturning = attribution.isReturning;
      }

      // The headline conversion event — fitting completed end-to-end
      track('fitting_completed', {
        source: p.source,
        top_head_id: data.recommendation.topHeads?.[0]?.id ?? 'unknown',
        had_rationale: !!data.rationale,
        is_returning: attribution?.isReturning ?? false,
        utm_source: attribution?.utmSource ?? 'none',
      });

      // Store anonymous session data for analytics
      fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(session),
      }).catch(console.error);
    } catch (err) {
      console.error('Recommendation error:', err);
      const message = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      track('fitting_failed', { reason: message.slice(0, 80), source: p.source });
      setError(message);
      setAppState('entry');
    }
  }, []);

  function handleReset() {
    setAppState('start');
    setProfile(null);
    setRecommendation(null);
    setRationale(null);
    setError(null);
    setProcStep(1);
  }

  return (
    <>
      {mode === 'choose' && home}

      {mode === 'driver' && (
        <>
          {appState === 'start' && (
            <DriverStart onPick={(e) => { setEntry(e); setAppState('entry'); track('driver_entry_picked', { entry: e }); }} />
          )}
          {appState === 'entry' && (
            <main className="fit-main">
              <h1 className="fit-title">{entry === 'questions' ? 'Answer a few questions' : 'Check your numbers'}</h1>
              <UnifiedDriverIntake entry={entry} onProfile={handleProfile} onBack={() => setAppState('start')} error={error} />
            </main>
          )}
          {appState === 'processing' && <ProcessingState currentStep={procStep} />}
          {appState === 'results' && profile && recommendation && (
            <Results
              profile={profile}
              recommendation={recommendation}
              rationale={rationale}
              sessionId={sessionRef.current.id}
              onReset={handleReset}
            />
          )}
        </>
      )}

      {mode === 'bag' && bagState === 'intake' && (
        <UnifiedBagIntake onProfile={handleBagProfile} error={bagError} />
      )}
      {mode === 'bag' && bagState === 'processing' && (
        <ProcessingState currentStep={bagProcStep} steps={BAG_STEPS} />
      )}
      {mode === 'bag' && bagState === 'results' && bagResponse && (
        <BagResults
          current={bagProfileRef.current?.currentTopOfBag}
          response={bagResponse}
          sessionId={bagSessionIdRef.current}
          onReset={handleBagReset}
          onRefit={handleBagRefit}
        />
      )}

    </>
  );
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
