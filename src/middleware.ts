import { NextResponse, type NextRequest } from 'next/server';
import { isRegionBlocked, REGION_BLOCK_HTML } from '@/lib/regionBlock';

/**
 * Runs on Vercel's edge before any page or API route. Visitors from where
 * fit.golf isn't offered yet (src/lib/regionBlock.ts) get a short notice,
 * HTTP 451, and none of the site.
 */
export function middleware(req: NextRequest) {
  if (!isRegionBlocked(req.headers.get('x-vercel-ip-country'), req.nextUrl.pathname)) {
    return NextResponse.next();
  }
  return new NextResponse(REGION_BLOCK_HTML, {
    status: 451,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export const config = {
  // Everything except Next's own static files.
  matcher: ['/((?!_next/static|_next/image).*)'],
};
