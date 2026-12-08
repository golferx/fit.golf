import { NextRequest, NextResponse } from 'next/server';
import { safeReturnPath } from '@/lib/safeRedirect';
import {
  GRINT_BASE_URL,
  GRINT_CLIENT_ID,
  GRINT_REDIRECT_URI,
  GRINT_SCOPES,
  generateCodeVerifier,
  generateCodeChallenge,
  randomBase64Url,
} from '@/lib/grint';

export const dynamic = 'force-dynamic';

/**
 * Start the Grint OAuth (PKCE) flow.
 *
 *   GET /api/auth/grint/start[?return_to=/intake]
 *
 * Generates state + code_verifier, stores them in short-lived httpOnly
 * cookies, and 302-redirects the user to Grint's authorize endpoint.
 * The callback route reads the cookies back and exchanges the code.
 */
export async function GET(req: NextRequest) {
  if (!GRINT_CLIENT_ID) {
    return NextResponse.json(
      { error: 'THE_GRINT_CLIENT_ID is not configured' },
      { status: 503 }
    );
  }

  const url = new URL(req.url);
  // Only same-site paths survive (no '//host', backslash or off-site URLs).
  const returnTo = safeReturnPath(url.searchParams.get('return_to'), url.origin);
  // When switching between sandbox accounts, Grint's own session is sticky —
  // re-authorizing silently returns the already-logged-in user. force_login=1
  // adds prompt=login so Grint re-prompts for credentials and we can connect a
  // different account.
  const forceLogin = url.searchParams.get('force_login') === '1';

  const state = randomBase64Url(24);
  const verifier = generateCodeVerifier();
  const challenge = await generateCodeChallenge(verifier);

  // Need or generate a stable session id so the callback can persist tokens
  // against the same key the /api/grint/me route will read from later.
  let grintSessionId = req.cookies.get('grint_session')?.value;
  if (!grintSessionId) grintSessionId = randomBase64Url(16);

  const authorizeUrl = new URL(`${GRINT_BASE_URL}/oauth/authorize`);
  authorizeUrl.searchParams.set('client_id', GRINT_CLIENT_ID);
  authorizeUrl.searchParams.set('redirect_uri', GRINT_REDIRECT_URI);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('scope', GRINT_SCOPES);
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('code_challenge', challenge);
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  // Force re-authentication so a different sandbox account can be selected.
  // Standard OIDC param; Grint ignores it harmlessly if unsupported.
  if (forceLogin) authorizeUrl.searchParams.set('prompt', 'login');

  const res = NextResponse.redirect(authorizeUrl.toString());

  const cookieOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
  };

  // Short-lived OAuth state (10 min)
  res.cookies.set('grint_oauth_state', state, { ...cookieOpts, maxAge: 600 });
  res.cookies.set('grint_oauth_verifier', verifier, { ...cookieOpts, maxAge: 600 });
  res.cookies.set('grint_oauth_return_to', returnTo, { ...cookieOpts, maxAge: 600 });
  // Long-lived session id (90d) — keys the token bundle in KV
  res.cookies.set('grint_session', grintSessionId, {
    ...cookieOpts,
    maxAge: 90 * 86400,
  });

  return res;
}
