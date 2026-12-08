/**
 * Simple in-memory sliding-window rate limiter.
 *
 * Note: In-memory only — works for single-instance deployments.
 * On Vercel serverless each cold start is a fresh Map, so this
 * provides best-effort protection rather than absolute enforcement.
 */
import { createHash } from 'crypto';
import { getKv } from '@/lib/kv';

const store = new Map<string, number[]>();

/**
 * Check whether the given IP is within its rate limit.
 * Returns `true` if the request is allowed, `false` if rate-limited.
 */
export function checkRateLimit(ip: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const timestamps = store.get(ip) ?? [];
  const recent = timestamps.filter((t) => t > now - windowMs);

  if (recent.length >= limit) {
    store.set(ip, recent);
    return false;
  }

  recent.push(now);
  store.set(ip, recent);
  return true;
}

/**
 * Rate limit shared by every server instance, kept in KV: at most `limit` hits
 * per `windowSec` for `key`. The in-memory limiter above resets on every cold
 * start, so anything an attacker could farm (emails, ratings, fittings) uses
 * this one. Falls back to the per-instance limiter when KV isn't configured or
 * errors, so a store outage never opens the gate completely.
 *
 * Keys are hashed before they're stored, so IP addresses and email addresses
 * never sit in the store in readable form.
 */
export async function checkSharedRateLimit(key: string, limit: number, windowSec: number): Promise<boolean> {
  const hashed = createHash('sha256').update(key).digest('hex').slice(0, 32);
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    try {
      const kv = await getKv();
      const k = `ratelimit:${hashed}`;
      // Create the counter with its expiry first, so a failure between the two
      // calls can never leave a counter that lives forever.
      await kv.set(k, 0, { nx: true, ex: windowSec });
      const n = await kv.incr(k);
      return n <= limit;
    } catch (err) {
      console.warn('Shared rate limit unavailable, using the per-instance limit:', err);
    }
  }
  return checkRateLimit(`shared:${hashed}`, limit, windowSec * 1000);
}

/** Extract client IP from request headers (works behind Vercel / Cloudflare / nginx) */
export function getClientIp(req: Request): string {
  return (
    (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  );
}

// Periodic cleanup to prevent unbounded memory growth
if (typeof globalThis !== 'undefined') {
  const CLEANUP_INTERVAL = 60_000;
  const cleanup = () => {
    const cutoff = Date.now() - 120_000;
    for (const [ip, timestamps] of store) {
      const filtered = timestamps.filter((t) => t > cutoff);
      if (filtered.length === 0) store.delete(ip);
      else store.set(ip, filtered);
    }
  };
  // Avoid duplicate intervals in hot-reload
  if (!(globalThis as Record<string, unknown>).__rateLimitCleanup) {
    (globalThis as Record<string, unknown>).__rateLimitCleanup = setInterval(cleanup, CLEANUP_INTERVAL);
  }
}
