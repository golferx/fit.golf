'use client';
import { useEffect } from 'react';
import {
  initAnalytics,
  captureAttribution,
  installFormFieldTracking,
} from '@/lib/analytics';

/**
 * Mount-once component that initializes PostHog + cross-cutting client-side
 * analytics hooks:
 *   - PostHog (event capture + session recordings)
 *   - Attribution capture (UTM / referrer / cohort signal, stashed in
 *     sessionStorage for forwarding into the KV session record on submit)
 *   - Global focusin listener for form-field tracking
 *
 * Render this once in the root layout. Vercel Analytics initializes
 * separately via the <Analytics /> component.
 */
export default function AnalyticsInit() {
  useEffect(() => {
    initAnalytics();
    captureAttribution();
    installFormFieldTracking();
  }, []);
  return null;
}
