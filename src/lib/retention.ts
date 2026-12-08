/**
 * How long each kind of stored record is kept (Privacy Policy → Data Retention).
 *
 * New records get their lifetime as a KV TTL when written. /api/cron/retention
 * applies the same lifetimes to records written before these existed, and
 * removes the session link from Awin sale reports once they are 24 months old
 * (the money fields stay for accounting).
 *
 * Kept elsewhere, unchanged: fitting sessions, bag sessions and Grint tokens
 * 90 days; ratings 365 days. The anonymized learning log and the pooled crowd
 * counters carry no identifier and are kept indefinitely.
 */

const DAY = 86400;

export const RETENTION_SECONDS = {
  /** Emailed results: same life as the fitting session they point to. */
  share: 90 * DAY,
  bagShare: 90 * DAY,
  feedback: 730 * DAY,
  /** Fitter nominations and fitter applications. */
  referral: 730 * DAY,
  /** Fitter waitlist. */
  waitlist: 730 * DAY,
  /** How long an Awin sale report stays linked to the fitting session. */
  awinSessionLink: 730 * DAY,
} as const;

/** A record already past its lifetime when the cron first sees it gets this
 *  long before it is deleted, so nothing disappears the moment we deploy. */
export const LEGACY_GRACE_SECONDS = 7 * DAY;

/** Record types the cron backfills: index list → record key prefix + lifetime. */
export const RETAINED_LISTS = [
  { index: 'share:all', prefix: 'share:', ttl: RETENTION_SECONDS.share },
  { index: 'bag-share:all', prefix: 'bag-share:', ttl: RETENTION_SECONDS.bagShare },
  { index: 'feedback:all', prefix: 'feedback:', ttl: RETENTION_SECONDS.feedback },
  { index: 'referral:all', prefix: 'referral:', ttl: RETENTION_SECONDS.referral },
  { index: 'waitlist:all', prefix: 'waitlist:', ttl: RETENTION_SECONDS.waitlist },
] as const;

/**
 * TTL to give a record that has none yet: whatever remains of its lifetime,
 * but never less than the grace period. Null when the timestamp is unusable,
 * so a record is never expired on a guess.
 */
export function backfillTtlSeconds(timestamp: string | undefined, ttl: number, now: number): number | null {
  const t = timestamp ? Date.parse(timestamp) : NaN;
  if (!Number.isFinite(t)) return null;
  const remaining = Math.floor((t + ttl * 1000 - now) / 1000);
  return Math.max(remaining, LEGACY_GRACE_SECONDS);
}

interface AwinRecordLike {
  receivedAt?: string;
  clickref2?: string;
  rawParams?: Record<string, string>;
}

/**
 * The Awin sale report with its session link removed once it is past the
 * retention window, or null when nothing needs to change. The webhook secret
 * is also dropped from rawParams if an older record still carries it.
 */
export function scrubAwinRecord<T extends AwinRecordLike>(rec: T, now: number): T | null {
  const t = rec.receivedAt ? Date.parse(rec.receivedAt) : NaN;
  const expired = Number.isFinite(t) && now - t >= RETENTION_SECONDS.awinSessionLink * 1000;
  const out: T = { ...rec };
  const raw = { ...(rec.rawParams ?? {}) };
  let changed = false;
  if ('secret' in raw) {
    delete raw.secret;
    changed = true;
  }
  if (expired) {
    if (out.clickref2 !== undefined) {
      delete out.clickref2;
      changed = true;
    }
    if ('clickref2' in raw) {
      delete raw.clickref2;
      changed = true;
    }
  }
  if (!changed) return null;
  if (rec.rawParams) out.rawParams = raw;
  return out;
}
