/**
 * Owner-gating for fit.golf's non-public tools: the fitting-insights page, the
 * /api/fitting-analyze endpoint and the owner path of
 * /api/fitting-observations.
 *
 * There are no accounts. The owner sets a long random OWNER_KEY in the
 * environment and enters it once on /fitting-insights; /api/owner/sign-in then
 * sets an HttpOnly cookie holding a signed, expiring token. The token is an
 * HMAC of its issue time under OWNER_KEY, so nothing is stored server-side and
 * changing OWNER_KEY signs every browser out.
 */
import { createHmac } from 'crypto';
import { cookies } from 'next/headers';
import { safeEqual } from './safeEqual';

export const OWNER_COOKIE = 'fitgolf_owner';
export const OWNER_SESSION_DAYS = 30;
const MIN_KEY_LENGTH = 32;

function ownerKey(): string | null {
  const key = process.env.OWNER_KEY ?? '';
  return key.length >= MIN_KEY_LENGTH ? key : null;
}

function sign(key: string, issuedAt: string): string {
  return createHmac('sha256', key).update(`fitgolf-owner|${issuedAt}`).digest('hex');
}

/** True when `key` is the configured owner key (constant-time). Always false
 *  when OWNER_KEY is unset or too short. */
export function isOwnerKey(key: unknown): boolean {
  const expected = ownerKey();
  return !!expected && typeof key === 'string' && safeEqual(key, expected);
}

/** A fresh session token: "<issued-at base36>.<signature>". */
export function issueOwnerToken(now = Date.now()): string {
  const key = ownerKey();
  if (!key) throw new Error('OWNER_KEY is not configured');
  const issuedAt = now.toString(36);
  return `${issuedAt}.${sign(key, issuedAt)}`;
}

/** True for a token this key signed that hasn't expired. */
export function isOwnerToken(token: string | undefined, now = Date.now()): boolean {
  const key = ownerKey();
  if (!key || !token) return false;
  const [issuedAt, signature] = token.split('.');
  if (!issuedAt || !signature) return false;
  const issued = Number.parseInt(issuedAt, 36);
  if (!Number.isFinite(issued) || issued > now) return false;
  if (now - issued > OWNER_SESSION_DAYS * 86_400_000) return false;
  return safeEqual(signature, sign(key, issuedAt));
}

/** True when the current request carries a valid owner cookie. Always await it:
 *  an unawaited promise counts as true and would let anyone in. */
export async function isOwnerRequest(): Promise<boolean> {
  return isOwnerToken((await cookies()).get(OWNER_COOKIE)?.value);
}
