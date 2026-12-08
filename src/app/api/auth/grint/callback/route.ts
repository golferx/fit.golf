import { NextRequest, NextResponse } from 'next/server';
import { safeReturnPath } from '@/lib/safeRedirect';
import {
  exchangeCodeForTokens,
  saveTokens,
  grintFetch,
  GRINT_API_VERSION as V,
} from '@/lib/grint';

export const dynamic = 'force-dynamic';

/**
 * OAuth callback — Grint redirects here with ?code=&state= after the user
 * approves access. We verify state, exchange the code for tokens, persist
 * the bundle to KV (keyed by the grint_session cookie), and redirect the
 * user back into the app with ?grint=connected.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  const cookieState = req.cookies.get('grint_oauth_state')?.value;
  const verifier = req.cookies.get('grint_oauth_verifier')?.value;
  const grintSessionId = req.cookies.get('grint_session')?.value;
  const returnTo = req.cookies.get('grint_oauth_return_to')?.value || '/';

  const origin = url.origin;

  if (error) return redirectWithStatus(origin, returnTo, 'error', error);
  if (!state || !cookieState || state !== cookieState) {
    return redirectWithStatus(origin, returnTo, 'error', 'invalid_state');
  }
  if (!code || !verifier || !grintSessionId) {
    return redirectWithStatus(origin, returnTo, 'error', 'missing_params');
  }

  try {
    const tokens = await exchangeCodeForTokens(code, verifier);

    // Best-effort: cache the Grint user_id so user-scoped endpoints don't
    // need a second profile lookup later.
    try {
      const { data, updatedTokens } = await grintFetch<{ data?: { user_id?: string | number } }>(
        `/${V}/users/current`,
        tokens
      );
      const finalTokens = updatedTokens ?? tokens;
      finalTokens.grintUserId = data?.data?.user_id;
      await saveTokens(grintSessionId, finalTokens);
    } catch (profileErr) {
      console.warn('Grint profile lookup after token exchange failed (non-fatal):', profileErr);
      await saveTokens(grintSessionId, tokens);
    }
  } catch (err) {
    console.error('Grint token exchange error:', err);
    return redirectWithStatus(origin, returnTo, 'error', 'token_exchange_failed');
  }

  const res = redirectWithStatus(origin, returnTo, 'connected');
  res.cookies.delete('grint_oauth_state');
  res.cookies.delete('grint_oauth_verifier');
  res.cookies.delete('grint_oauth_return_to');
  return res;
}

function redirectWithStatus(
  origin: string,
  returnTo: string,
  status: string,
  detail?: string
): NextResponse {
  // Re-checked here too: the cookie came back from the browser.
  const target = new URL(safeReturnPath(returnTo, origin), origin);
  target.searchParams.set('grint', status);
  if (detail) target.searchParams.set('grint_error', detail);
  return NextResponse.redirect(target.toString());
}
