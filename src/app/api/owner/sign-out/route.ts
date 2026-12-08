import { NextResponse } from 'next/server';
import { OWNER_COOKIE } from '@/lib/ownerAuth';

/** Clears the owner session cookie. */
export function POST() {
  const res = new NextResponse(null, { status: 204 });
  res.cookies.set(OWNER_COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return res;
}
