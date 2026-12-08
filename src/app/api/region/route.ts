import { NextRequest, NextResponse } from 'next/server';
import { productAnalyticsAllowed } from '@/lib/regionBlock';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

/**
 * GET /api/region -> { productAnalytics: boolean }
 *
 * Pages are cached and can't read Vercel's location headers, so the browser
 * asks here before starting PostHog. The answer is a yes or no; the country
 * and region are not returned, logged or stored.
 */
export function GET(req: NextRequest) {
  const productAnalytics = productAnalyticsAllowed(
    req.headers.get('x-vercel-ip-country'),
    req.headers.get('x-vercel-ip-country-region')
  );
  return NextResponse.json({ productAnalytics }, { headers: { 'cache-control': 'no-store' } });
}
