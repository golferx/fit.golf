import { NextRequest, NextResponse } from 'next/server';
import type { SwingProfile } from '@/lib/types';
import type { BagFitResult } from '@/app/api/bag-fit/route';
import { getKv } from '@/lib/kv';
import { isSessionId } from '@/lib/crowd';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';

/**
 * Bag-fitting session persistence (parallel to /api/session for drivers).
 *
 * Called by page.tsx after a successful bag-fit. Stores the session under
 * `bag-session:{id}` with a 90-day TTL. The /api/awin-conversion route can
 * be extended later to fall back to this namespace when correlating bag
 * conversions back to a session (the cohort-attribution block in
 * awin-conversion is currently gated to driver `head` clicks, so no
 * crossover today).
 *
 * Why a separate namespace from `session:`?
 *  - Driver sessions carry crowd-sourcing state (cohortKey, contributed,
 *    recommendations.topHeads) that doesn't apply to bag fittings
 *  - Keeping the two streams separate means the admin export and crowd
 *    aggregation pipelines don't have to filter by record shape
 *  - Cleaner mental model: one KV namespace per fitting flow
 */

export interface BagSession {
  id: string;
  timestamp: string;
  /** Was the speed auto-filled from a launch monitor PDF, or hand-typed? */
  source: 'pdf' | 'manual';
  profile: SwingProfile;
  result: BagFitResult | null;
  rationale: { headline: string; body: string } | null;
  deviceType: 'mobile' | 'desktop';
  // Attribution fields — populated client-side from sessionStorage on
  // submit (same pattern as the driver Session). All optional so future
  // record-shape changes don't break existing entries.
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  referrer?: string | null;
  referrerDomain?: string | null;
  landingPath?: string | null;
  isReturning?: boolean;
}

export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    if (raw.length > 64_000) {
      return NextResponse.json({ error: 'Session data too large' }, { status: 413 });
    }
    const session: BagSession = JSON.parse(raw);

    if (!isSessionId(session?.id)) {
      return NextResponse.json({ error: 'Invalid session data' }, { status: 400 });
    }
    if (!(await checkSharedRateLimit(`bag-session-ip:${getClientIp(req)}`, 120, 3_600))) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }
    // Never store a player name, whatever the browser sends.
    if (session.profile && typeof session.profile === 'object') delete session.profile.playerName;

    // KV-optional: graceful degradation for local dev without KV configured.
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        const TTL_DAYS = 90;
        await kv.set(`bag-session:${session.id}`, JSON.stringify(session), {
          ex: TTL_DAYS * 86400,
        });
        // Global index for the admin export — bag-session:all is the
        // canonical list, capped at 1000 entries to keep the list lookup
        // cheap. Older sessions are still readable individually via the
        // bag-session:{id} key until the 90-day TTL expires.
        await kv.lpush('bag-session:all', session.id);
        await kv.ltrim('bag-session:all', 0, 999);
      } catch (kvError) {
        console.warn('Bag-session KV storage failed (non-fatal):', kvError);
      }
    } else {
      console.info('Bag-session received but KV not configured — skipping storage.');
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Bag-session API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
