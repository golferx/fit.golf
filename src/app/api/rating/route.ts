import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import {
  ratingKey,
  ratingBySessionKey,
  ratingByHeadKey,
  RATING_INDEX_KEY,
  recordCohortHelpful,
  isSessionId,
  getServedFit,
  claimOnce,
  type RatingRecord,
} from '@/lib/crowd';
import { getKv } from '@/lib/kv';

export const maxDuration = 15;
export const dynamic = 'force-dynamic';

/**
 * Post-fitting outcome rating. Captures the user's "was this helpful?" (and
 * optional "did you buy it?") answer, linked to their anonymous session and
 * the recommended head. Helpful ratings feed the crowd prior; the purchase
 * answer is stored with the rating and never affects recommendations.
 *
 *   POST /api/rating
 *   { sessionId, helpful: boolean, purchased?: boolean }
 *
 * The head and cohort come from what /api/recommend served for this session
 * (ServedFit in src/lib/crowd.ts); values the browser sends are ignored. One
 * rating per served fit.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 10, 60_000)) {
      return NextResponse.json(
        { error: 'Too many submissions. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    if (!(await checkSharedRateLimit(`rating-ip:${ip}`, 30, 3_600))) {
      return NextResponse.json(
        { error: 'Too many submissions. Please try again later.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const sessionId = body.sessionId;
    const helpful = body.helpful === true;
    const purchased = body.purchased === true ? true : undefined;

    if (!isSessionId(sessionId) || typeof body.helpful !== 'boolean') {
      return NextResponse.json({ error: 'sessionId and helpful are required.' }, { status: 400 });
    }

    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const served = await getServedFit(sessionId);
        // No served fit (expired, or never real), or already rated: accept
        // quietly so the UI doesn't show an error, but record nothing.
        if (!served || !(await claimOnce(`fit:rated:${sessionId}:${served.topHeadId}`))) {
          return NextResponse.json({ ok: true });
        }
        const { cohortKey, topHeadId: headId } = served;
        const entry: RatingRecord = {
          id: Math.random().toString(36).slice(2, 12),
          timestamp: new Date().toISOString(),
          sessionId,
          cohortKey,
          headId,
          helpful,
          purchased,
        };
        const kv = await getKv();
        await kv.set(ratingKey(entry.id), JSON.stringify(entry), { ex: 365 * 86400 });
        await kv.lpush(RATING_INDEX_KEY, entry.id);
        await kv.lpush(ratingBySessionKey(sessionId), entry.id);
        await kv.lpush(ratingByHeadKey(headId), entry.id);
        // Aggregate the helpful signal into the cohort table (best-effort).
        await recordCohortHelpful(cohortKey, headId, helpful);
      } catch (kvError) {
        console.warn('Rating KV storage failed (non-fatal):', kvError);
        // Best-effort — still return ok so the UI doesn't show an error
      }
    } else {
      console.info('Rating received but KV not configured — skipping storage.');
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Rating API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
