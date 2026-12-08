import { NextRequest, NextResponse } from 'next/server';
import { deleteTokens } from '@/lib/grint';

export const dynamic = 'force-dynamic';

/**
 * Disconnect The Grint — removes the stored token bundle and clears
 * the session cookie. Idempotent: safe to call when not connected.
 */
export async function POST(req: NextRequest) {
  const grintSessionId = req.cookies.get('grint_session')?.value;
  if (grintSessionId) {
    try {
      await deleteTokens(grintSessionId);
    } catch (err) {
      console.warn('Grint disconnect: KV delete failed (non-fatal):', err);
    }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete('grint_session');
  res.cookies.delete('grint_oauth_state');
  res.cookies.delete('grint_oauth_verifier');
  res.cookies.delete('grint_oauth_return_to');
  return res;
}
