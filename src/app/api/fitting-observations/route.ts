import { NextRequest, NextResponse } from 'next/server';
import { isOwnerRequest } from '@/lib/ownerAuth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { appendObservation, type ObservationSource, type ObservedHead } from '@/lib/fittingObservations';
import { observedHeadsFromLmSessions, lmImportKey, isImportId, type LMSession } from '@/lib/lmImport';
import { getKv } from '@/lib/kv';
import type { MeasuredShot, SpinClass } from '@/lib/measuredFit';
import type { ClubClass } from '@/lib/clubModels';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Ingest one measured fitting into the anonymised learning log.
 *
 *   POST /api/fitting-observations
 *   owner:     { source: 'owner', provider?, hand?, heads: [{ tag, spinClass?, n, avg }] }
 *   user import: { source: 'user-link', consent: true, importId }
 *
 * CONSENT (privacy gate): a user-sourced fitting is stored ONLY with an explicit
 * consent:true. Owner-sourced fittings require an owner session instead. Either
 * way the stored record carries no player identity — just anonymous equipment
 * tags + session-average numbers, every one range-checked here. A single
 * fitting compares ≥2 heads, so we require that.
 *
 * User contributions carry no numbers of their own: they name an import that
 * /api/lm-import read (a TrackMan link, or a Foresight file) and held
 * server-side, and the record is built from that copy, once. A file could have
 * been edited before it was uploaded; that is accepted, and its records are
 * marked 'user-csv' so they can be told apart.
 */

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

// What a request may say it is. 'user-csv' is set here, from the import itself,
// and nothing produces 'user-pdf' yet.
const SOURCES: ObservationSource[] = ['owner', 'user-link'];
const SPIN_CLASSES = new Set<SpinClass>(['low', 'mid', 'max', 'mini', 'unknown']);
const CLUB_CLASSES = new Set<ClubClass>(['driver', 'fairway-wood', 'hybrid', 'iron', 'unknown']);

/** Clamp a value into [lo, hi], or return undefined when it isn't a finite
 *  number in a plausible range (junk is dropped, not stored). */
function num(v: unknown, lo: number, hi: number): number | undefined {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) return undefined;
  return n;
}

/** Sanitise one head; returns null if it lacks the two numbers the learning
 *  aggregation needs (ball speed + total distance). */
function cleanHead(raw: unknown): ObservedHead | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Record<string, unknown>;
  const a = (h.avg ?? {}) as Record<string, unknown>;
  const ballSpeed = num(a.ballSpeed, 60, 250);
  const total = num(a.total, 50, 400);
  if (ballSpeed === undefined || total === undefined) return null;
  const avg: MeasuredShot = {
    clubSpeed: num(a.clubSpeed, 40, 160) ?? 0,
    ballSpeed,
    smash: num(a.smash, 1, 1.7) ?? 0,
    carry: num(a.carry, 40, 400) ?? 0,
    total,
    spin: num(a.spin, 500, 8000) ?? 0,
    launchAngle: num(a.launchAngle, -5, 30) ?? 0,
    attackAngle: num(a.attackAngle, -15, 15),
    landingAngleDeg: num(a.landingAngleDeg, 5, 70),
    apexFt: num(a.apexFt, 10, 250),
  };
  const spinClass = typeof h.spinClass === 'string' && SPIN_CLASSES.has(h.spinClass as SpinClass)
    ? (h.spinClass as SpinClass)
    : undefined;
  const clubClass = typeof h.clubClass === 'string' && CLUB_CLASSES.has(h.clubClass as ClubClass)
    ? (h.clubClass as ClubClass)
    : undefined;
  return {
    tag: String(h.tag ?? 'head').slice(0, 80),
    spinClass,
    n: num(h.n, 1, 500) ?? 1,
    avg,
    isGamer: h.isGamer === true || undefined,
    clubClass,
  };
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(`fitobs-ip:${ip}`, 10, 60_000)) {
    return bad('Too many submissions. Please wait a moment.', 429);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return bad('Invalid request.');
  }

  const source = String(body.source ?? '') as ObservationSource;
  if (!SOURCES.includes(source)) return bad('Unknown source.');

  // Authorisation / consent gate, and where the numbers come from.
  let rawHeads: unknown[];
  let provider: string | undefined;
  let storedAs: ObservationSource = source;
  if (source === 'owner') {
    if (!(await isOwnerRequest())) return bad('Owner sign-in required.', 401);
    rawHeads = Array.isArray(body.heads) ? body.heads : [];
    provider = typeof body.provider === 'string' ? body.provider.slice(0, 40) : undefined;
  } else {
    // user-link — explicit opt-in required, no account needed.
    if (body.consent !== true) return bad('Consent is required to contribute a fitting.', 403);
    if (!isImportId(body.importId)) return bad('Missing import.');
    if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
      return bad('Could not save right now — please try again later.', 503);
    }
    // getdel: each import can be contributed once.
    const kv = await getKv();
    const held = await kv.getdel<string | { provider?: string; sessions?: LMSession[] }>(lmImportKey(body.importId));
    const imp = typeof held === 'string' ? JSON.parse(held) : held;
    if (!imp || !Array.isArray(imp.sessions)) return bad('That import has expired. Paste the link again.', 410);
    rawHeads = observedHeadsFromLmSessions(imp.sessions);
    provider = typeof imp.provider === 'string' ? imp.provider.slice(0, 40) : undefined;
    if (provider === 'foresight') storedAs = 'user-csv';
  }

  if (rawHeads.length > 30) return bad('Too many sessions in one fitting.');
  const heads = rawHeads.map(cleanHead).filter((h): h is ObservedHead => h !== null);
  if (heads.length < 2) return bad('A fitting needs at least two comparable sessions.');

  const hand = body.hand === 'RH' || body.hand === 'LH' ? body.hand : undefined;

  const stored = await appendObservation({ source: storedAs, provider, hand, heads });
  if (!stored) return bad('Could not save right now — please try again later.', 503);
  return NextResponse.json({ ok: true, seq: stored.seq, heads: heads.length });
}
