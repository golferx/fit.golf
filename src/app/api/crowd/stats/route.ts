import { NextResponse } from 'next/server';
import { CROWD_FITTING_COUNT_KEY } from '@/lib/crowd';
import { getKv } from '@/lib/kv';

export const dynamic = 'force-dynamic';

/**
 * Public crowd stats for social proof.
 *
 *   GET /api/crowd/stats  ->  { fittingCount: number }
 *
 * Returns the global running total of contributed fittings. The UI only
 * surfaces it once it crosses the display threshold (5) — below that the
 * number is weak social proof, so the client hides it.
 */
export async function GET() {
  let fittingCount = 0;
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    try {
      const kv = await getKv();
      const raw = await kv.get<number | string>(CROWD_FITTING_COUNT_KEY);
      fittingCount = typeof raw === 'number' ? raw : parseInt(String(raw ?? '0'), 10) || 0;
    } catch (err) {
      console.warn('Crowd stats read failed (non-fatal):', err);
    }
  }
  return NextResponse.json(
    { fittingCount },
    { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=60' } }
  );
}
