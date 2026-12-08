import { NextRequest, NextResponse } from 'next/server';
import { hasBearer } from '@/lib/safeEqual';
import { RETAINED_LISTS, backfillTtlSeconds, scrubAwinRecord } from '@/lib/retention';
import { getKv } from '@/lib/kv';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// @vercel/kv sends its requests with `cache: "default"`, so inside a GET route
// handler Next caches the store's replies and later runs read stale TTLs and
// records. force-dynamic alone does not stop that; this does.
export const fetchCache = 'force-no-store';

/**
 * Daily retention job (schedule: vercel.json `crons`). Secured by CRON_SECRET:
 * Vercel sends `Authorization: Bearer <CRON_SECRET>` on cron invocations.
 *
 * 1. Records written before the retention periods existed have no TTL. Each
 *    gets the rest of its lifetime from src/lib/retention.ts, never less than
 *    7 days, so nothing disappears the moment this ships.
 * 2. Awin sale reports older than 24 months lose their session link; the
 *    money fields stay for accounting. Any stored webhook secret is removed.
 *
 * New records already get their TTL when written, so after the first run this
 * mostly has nothing to do. Safe to re-run: it only touches records without a
 * TTL and Awin reports that still need scrubbing.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured — refusing to run.' }, { status: 500 });
  }
  if (!hasBearer(req, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    return NextResponse.json({ ok: true, skipped: 'KV not configured' });
  }

  const kv = await getKv();
  const now = Date.now();
  const parse = <T,>(raw: unknown): T | null =>
    raw == null ? null : ((typeof raw === 'string' ? JSON.parse(raw) : raw) as T);

  const lists: Record<string, { withoutTtl: number; ttlSet: number; noTimestamp: number }> = {};
  for (const list of RETAINED_LISTS) {
    const ids = (await kv.lrange<string>(list.index, 0, -1)) ?? [];
    const r = { withoutTtl: 0, ttlSet: 0, noTimestamp: 0 };
    for (const id of new Set(ids)) {
      const key = `${list.prefix}${id}`;
      if ((await kv.ttl(key)) !== -1) continue; // -2 = already gone, >= 0 = already expiring
      r.withoutTtl++;
      const rec = parse<{ timestamp?: string }>(await kv.get(key));
      const secs = backfillTtlSeconds(rec?.timestamp, list.ttl, now);
      if (secs === null) {
        r.noTimestamp++; // never expire a record on a guess; logged for a human
        continue;
      }
      await kv.expire(key, secs);
      r.ttlSet++;
    }
    lists[list.index] = r;
  }

  let awinScrubbed = 0;
  const awinIds = (await kv.lrange<string>('awin:all', 0, -1)) ?? [];
  for (const id of new Set(awinIds)) {
    const key = `awin:conversion:${id}`;
    const rec = parse<Record<string, unknown>>(await kv.get(key));
    if (!rec) continue;
    const next = scrubAwinRecord(rec, now);
    if (next) {
      await kv.set(key, JSON.stringify(next));
      awinScrubbed++;
    }
  }

  const noTimestamp = Object.values(lists).reduce((s, r) => s + r.noTimestamp, 0);
  if (noTimestamp) console.warn(`retention: ${noTimestamp} record(s) without a usable timestamp left as-is`);
  return NextResponse.json({ ok: true, lists, awinScrubbed });
}
