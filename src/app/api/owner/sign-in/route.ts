import { NextRequest, NextResponse } from 'next/server';
import { checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { isOwnerKey, issueOwnerToken, OWNER_COOKIE, OWNER_SESSION_DAYS } from '@/lib/ownerAuth';

export const runtime = 'nodejs';

/** Owner sign-in: { key } → owner session cookie. See src/lib/ownerAuth.ts. */
export async function POST(req: NextRequest) {
  // Five tries per address per 15 minutes, shared across server instances.
  if (!(await checkSharedRateLimit(`owner-sign-in:${getClientIp(req)}`, 5, 900))) {
    return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 });
  }
  let key: unknown;
  try {
    ({ key } = await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (!isOwnerKey(key)) {
    return NextResponse.json({ error: 'That key is not right.' }, { status: 401 });
  }
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(OWNER_COOKIE, issueOwnerToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: OWNER_SESSION_DAYS * 86_400,
  });
  return res;
}
