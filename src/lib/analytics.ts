/**
 * Dual analytics tracking — Vercel Web Analytics + PostHog.
 *
 * Vercel handles traffic / page views (privacy-friendly, no cookies).
 * PostHog handles behavior / funnels / session recordings.
 *
 * PostHog runs in memory-only mode (`persistence: 'memory'`): no cookies, no
 * localStorage, and its anonymous ID lasts only for the tab's session. Our own
 * code keeps one localStorage flag recording whether this browser has visited
 * before.
 *
 * PostHog starts only after /api/region says yes (it says no in Quebec; see
 * src/lib/regionBlock.ts). Events tracked while that answer is pending are
 * held, then sent or dropped with it. If the check fails, PostHog stays off.
 *
 * Server-side code can also import `track()` but it will no-op
 * (analytics are client-only — both libraries skip on the server).
 */

import { track as vercelTrack } from '@vercel/analytics';
import posthog from 'posthog-js';

let posthogInitialized = false;
/** 'pending' until /api/region answers; events wait in `held` meanwhile. */
let posthogDecision: 'pending' | 'on' | 'off' = 'pending';
const held: Array<() => void> = [];
const MAX_HELD = 30;
let initStarted = false;

/** Initialize PostHog on the client, if this visitor's region allows it.
 *  Safe to call multiple times. */
export function initAnalytics() {
  if (typeof window === 'undefined') return;
  if (initStarted) return;
  initStarted = true;

  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) {
    // No key configured — PostHog is gracefully disabled.
    // Vercel Analytics still runs via the <Analytics /> component.
    settle('off');
    return;
  }

  fetch('/api/region', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : { productAnalytics: false }))
    .then((d: { productAnalytics?: boolean }) => {
      if (d?.productAnalytics === true) startPosthog(key);
      settle(d?.productAnalytics === true ? 'on' : 'off');
    })
    .catch(() => settle('off'));
}

function settle(decision: 'on' | 'off') {
  posthogDecision = decision;
  const queued = held.splice(0);
  if (decision === 'on') {
    for (const run of queued) {
      try { run(); } catch { /* analytics never breaks the app */ }
    }
  }
}

/** Run a PostHog call now, later (once allowed), or never. */
function withPosthog(run: () => void) {
  if (posthogDecision === 'off') return;
  if (posthogDecision === 'pending') {
    if (held.length < MAX_HELD) held.push(run);
    return;
  }
  if (posthogInitialized) run();
}

function startPosthog(key: string) {
  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com',
    // ─── Cookie-less / privacy-first config ──────────────────────────
    persistence: 'memory',           // No cookies, no localStorage
    autocapture: false,              // We track events explicitly, not via auto-DOM-scraping
    capture_pageview: true,          // Standard pageview tracking
    capture_pageleave: true,         // Track when user leaves a page (key for drop-off detection)
    disable_session_recording: false, // Recordings ON — privacy-masked by default
    session_recording: {
      maskAllInputs: true,           // Form inputs are masked in recordings (no PII captured)
      maskTextSelector: '[data-private]', // Anything we tag as private is also masked
    },
    loaded: () => {
      posthogInitialized = true;
    },
  });

  posthogInitialized = true;
}

/**
 * Track a custom event. Fires to BOTH Vercel and PostHog.
 *
 * Naming convention: snake_case, descriptive verb-first.
 *   Good: 'fitting_started', 'pdf_extract_failed', 'shop_link_clicked'
 *   Bad:  'click', 'submit', 'event1'
 *
 * Properties should be flat key/value (no nested objects in Vercel,
 * limited support in PostHog). Numbers and short strings work best.
 */
export function track(event: string, properties?: Record<string, string | number | boolean>) {
  if (typeof window === 'undefined') return;

  // Vercel Analytics (lightweight)
  try {
    vercelTrack(event, properties);
  } catch {
    // Silent fail — analytics should never crash the app
  }

  // PostHog (richer), once this visitor's region allows it
  try {
    withPosthog(() => posthog.capture(event, properties));
  } catch {
    // Silent fail
  }
}

/**
 * Identify a user by anonymous session ID. Lets us connect events
 * across a single fitting session for funnel analysis.
 * No PII — just our internal anonymous session ID.
 */
export function identifySession(sessionId: string) {
  if (typeof window === 'undefined') return;
  try {
    withPosthog(() => posthog.identify(sessionId));
  } catch {
    // Silent fail
  }
}

// ─── Attribution + cohort capture ──────────────────────────────────────────
//
// On every page load we record:
//   1. UTM + referrer info, captured ONCE per browser session (so a deep
//      link doesn't get overwritten by an internal navigation) and stashed
//      in sessionStorage. This data is forwarded into the KV session
//      record at fitting-completion time.
//   2. Cohort signal — anyone who's seen the site before (regardless of
//      whether they completed a fitting) is flagged as returning.
//
// Both pieces of data are intentionally non-PII (just attribution hints
// and an opaque "seen before" boolean) so cookie-less / privacy posture
// is preserved.

export interface Attribution {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  referrer: string | null;        // document.referrer, host + path only
  referrerDomain: string | null;  // parsed hostname for clean grouping
  landingPath: string | null;     // first path the visitor hit this session
  isReturning: boolean;           // localStorage-derived, persists across visits
}

const ATTR_SESSION_KEY = 'fitgolf_attribution_v1';
const RETURNING_KEY = 'fitgolf_seen_before_v1';

/**
 * Capture attribution + cohort on first load of the session. Idempotent —
 * subsequent calls are no-ops, so internal navigations don't clobber the
 * original source. Should be called from AnalyticsInit on mount.
 */
export function captureAttribution(): void {
  if (typeof window === 'undefined') return;
  try {
    // If already captured this session, nothing to do
    if (sessionStorage.getItem(ATTR_SESSION_KEY)) return;

    const url = new URL(window.location.href);
    const params = url.searchParams;
    // Keep only where the visitor came from (host + path). The full referrer
    // can carry another site's query string (search terms, tokens), which we
    // have no reason to store.
    let referrer: string | null = null;
    let referrerDomain: string | null = null;
    if (document.referrer) {
      try {
        const ref = new URL(document.referrer);
        referrer = `${ref.origin}${ref.pathname}`;
        referrerDomain = ref.hostname || null;
      } catch {
        // malformed referrer — ignore
      }
    }

    // Cohort: have we seen this user before?
    const isReturning = localStorage.getItem(RETURNING_KEY) === '1';
    if (!isReturning) localStorage.setItem(RETURNING_KEY, '1');

    const attribution: Attribution = {
      utmSource: params.get('utm_source'),
      utmMedium: params.get('utm_medium'),
      utmCampaign: params.get('utm_campaign'),
      utmTerm: params.get('utm_term'),
      utmContent: params.get('utm_content'),
      referrer,
      referrerDomain,
      landingPath: url.pathname,
      isReturning,
    };

    sessionStorage.setItem(ATTR_SESSION_KEY, JSON.stringify(attribution));

    // Fire a session_started event so PostHog gets attribution + cohort
    // at the top of every behavioral funnel. We use a stable event name
    // (not $pageview) so we can filter for "real session start" cleanly.
    track('session_started', {
      utm_source: attribution.utmSource ?? 'none',
      utm_medium: attribution.utmMedium ?? 'none',
      utm_campaign: attribution.utmCampaign ?? 'none',
      referrer_domain: attribution.referrerDomain ?? 'direct',
      landing_path: attribution.landingPath ?? '/',
      is_returning: attribution.isReturning,
    });
  } catch (err) {
    // Storage is partitioned/blocked in some browsers — silent fallback.
    console.warn('captureAttribution failed (non-fatal):', err);
  }
}

/** Read the previously-captured attribution for forwarding into a session record. */
export function getAttribution(): Attribution | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(ATTR_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Attribution;
  } catch {
    return null;
  }
}

// ─── Form-field focus delegation ───────────────────────────────────────────
//
// A single document-level focusin listener fires `form_field_focused` for
// any element with `data-track-field`. This avoids manually wiring onFocus
// to every input — components just declare data attributes and the
// listener does the rest. PostHog's drop-off views surface the
// last-focused-field-before-leave automatically.

let formListenerInstalled = false;

export function installFormFieldTracking(): void {
  if (typeof window === 'undefined') return;
  if (formListenerInstalled) return;
  formListenerInstalled = true;

  document.addEventListener(
    'focusin',
    (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      // Determine field name: explicit data-track-field wins; otherwise
      // fall back to the input's `name` attribute. Either lets components
      // opt in without rewriting input markup.
      const explicit = target.closest<HTMLElement>('[data-track-field]');
      let field = explicit?.getAttribute('data-track-field') ?? null;
      if (!field) {
        const nameAttr =
          (target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).name;
        if (nameAttr && nameAttr.length > 0) field = nameAttr;
      }
      if (!field) return;
      // Locate the form scope by walking up to the nearest data-track-form
      const form =
        target.closest<HTMLElement>('[data-track-form]')?.getAttribute('data-track-form') ??
        'unspecified';
      track('form_field_focused', { form, field });
    },
    true // capture-phase so we catch focus before any stopPropagation
  );
}

// ─── Scroll-depth tracking ─────────────────────────────────────────────────
//
// Hook fires `scroll_depth_reached` with the percent threshold crossed
// (25 / 50 / 75 / 100). Designed to be called from result-page components
// to measure whether users scroll through the rationale to the Shop CTA.

const SCROLL_THRESHOLDS = [25, 50, 75, 100];

export function trackScrollDepth(label: string): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const reached = new Set<number>();
  const handler = () => {
    const doc = document.documentElement;
    const max = (doc.scrollHeight - doc.clientHeight) || 1;
    const pct = Math.min(100, Math.round((window.scrollY / max) * 100));
    for (const t of SCROLL_THRESHOLDS) {
      if (pct >= t && !reached.has(t)) {
        reached.add(t);
        track('scroll_depth_reached', { label, depth_pct: t });
      }
    }
  };
  window.addEventListener('scroll', handler, { passive: true });
  // Fire once on mount in case the user lands deep (anchor jump)
  handler();
  return () => window.removeEventListener('scroll', handler);
}
