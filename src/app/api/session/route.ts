import { NextRequest, NextResponse } from 'next/server';
import type { Session } from '@/lib/types';
import {
  CROWD_FITTING_COUNT_KEY,
  cohortSessionIndexKey,
  COHORT_INDEX_MAX,
  recordCohortShown,
  isSessionId,
  getServedFit,
  claimOnce,
} from '@/lib/crowd';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { getKv } from '@/lib/kv';

/** A fitting session record is a few KB; anything far larger isn't one. */
const MAX_SESSION_BYTES = 64_000;

export async function POST(req: NextRequest) {
  try {
    const raw = await req.text();
    if (raw.length > MAX_SESSION_BYTES) {
      return NextResponse.json({ error: 'Session data too large' }, { status: 413 });
    }
    const session: Session = JSON.parse(raw);
    // Never store a player name, whatever the browser sends.
    if (session?.swingData && typeof session.swingData === 'object') delete session.swingData.playerName;

    if (!isSessionId(session?.id)) {
      return NextResponse.json({ error: 'Invalid session data' }, { status: 400 });
    }

    const ip = getClientIp(req);
    if (!(await checkSharedRateLimit(`session-ip:${ip}`, 120, 3_600))) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    // Only store if Vercel KV is configured (graceful degradation for local dev)
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        // The cohort is whatever the server served for this session, not the
        // value the browser sent.
        const served = await getServedFit(session.id);
        session.cohortKey = served?.cohortKey;

        // Store with 90-day TTL
        await kv.set(`session:${session.id}`, JSON.stringify(session), { ex: 90 * 86400 });

        // ─── Crowdsourcing indexing (best-effort) ────────────────────
        // A contributed session bumps the global counter (powers the
        // social-proof "N fittings" number), joins its cohort index, and
        // counts as an impression for the #1 head the server served. Each
        // served fit counts once, however often the browser posts.
        if (session.contributed && served) {
          try {
            const first = await claimOnce(`fit:counted:${session.id}:${served.cohortKey}:${served.topHeadId}`);
            if (first) {
              await kv.incr(CROWD_FITTING_COUNT_KEY);
              const idxKey = cohortSessionIndexKey(served.cohortKey);
              await kv.lpush(idxKey, session.id);
              await kv.ltrim(idxKey, 0, COHORT_INDEX_MAX - 1);
              await recordCohortShown(served.cohortKey, served.topHeadId);
            }
          } catch (crowdErr) {
            console.warn('Crowd indexing failed (non-fatal):', crowdErr);
          }
        }
      } catch (kvError) {
        console.warn('KV storage failed (non-fatal):', kvError);
        // Continue — session storage is best-effort
      }
    } else {
      console.info('Session received but KV not configured — skipping storage.');
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Session API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
