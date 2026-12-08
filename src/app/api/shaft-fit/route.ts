import { NextRequest, NextResponse } from 'next/server';
import { runShaftFit, type ShaftFitProfile } from '@/lib/shaftFitEngine';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * Standalone shaft-fit endpoint. Server-side so the shaft catalog stays out of
 * the client bundle. Same architecture as /api/bag-fit.
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(`shaft-fit:${ip}`, 20, 60_000)) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment and try again.' },
      { status: 429 }
    );
  }

  let profile: ShaftFitProfile;
  try {
    ({ profile } = await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  if (
    !profile ||
    typeof profile.clubSpeedMph !== 'number' ||
    profile.clubSpeedMph < 50 ||
    profile.clubSpeedMph > 140
  ) {
    return NextResponse.json(
      { error: 'Club speed must be between 50 and 140 mph' },
      { status: 400 }
    );
  }

  const result = runShaftFit(profile);
  return NextResponse.json({ result });
}
