import { NextRequest, NextResponse } from 'next/server';
import { compareShafts } from '@/lib/shaftFitEngine';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/** What-if comparison: GET ?a={familyId}&aw={class}&b={familyId}&bw={class} */
export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(`shaft-compare:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });
  }
  const q = req.nextUrl.searchParams;
  const a = q.get('a') ?? '';
  const aw = q.get('aw') ?? '';
  const b = q.get('b') ?? '';
  const bw = q.get('bw') ?? '';
  if (!a || !aw || !b || !bw) {
    return NextResponse.json({ error: 'a, aw, b, bw are required' }, { status: 400 });
  }
  const comparison = compareShafts(a, aw, b, bw);
  if (!comparison) return NextResponse.json({ error: 'Shaft not found' }, { status: 404 });
  return NextResponse.json({ comparison });
}
