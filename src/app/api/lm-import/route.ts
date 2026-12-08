import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { importLmUrl, sessionToPrefill, LmError, supportedProviderLabels, lmImportKey } from '@/lib/lmImport';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { getKv } from '@/lib/kv';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Launch-monitor LINK import.
 *
 *   POST { url } → { provider, providerLabel, multi, importId?, sessions[], prefill? }
 *
 * Paste a shared launch-monitor report link (TrackMan today) and get the same
 * pre-fill the PDF upload produces — but easier. Single-session links return a
 * `prefill` directly; multi-session links return the `sessions` list so the
 * client can ask "which one is your swing?" before pre-filling.
 *
 * Abuse protection: per-IP rate limit; the import itself only ever calls a known
 * provider API (host allowlist + report-id validation in lmImport) — it never
 * fetches the user's raw URL, so there's no SSRF surface for random links.
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  // Each call makes an outbound fetch — keep it tight.
  if (!checkRateLimit(`lm-import:${ip}`, 12, 60_000)) {
    return NextResponse.json({ error: 'Too many imports. Please wait a moment.' }, { status: 429 });
  }

  let url: unknown;
  try {
    ({ url } = await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (typeof url !== 'string' || url.length === 0 || url.length > 2000) {
    return NextResponse.json({ error: 'Paste a launch-monitor report link.' }, { status: 400 });
  }

  try {
    const report = await importLmUrl(url);
    const multi = report.sessions.length > 1;
    // Attach a ready-to-apply prefill to every session so the client picker is
    // a one-click choice (no client-side re-mapping).
    const sessions = report.sessions.map((s) => ({ ...s, prefill: sessionToPrefill(s, report) }));
    // A multi-session shootout can be contributed to the learning log once
    // the user consents. Keep what the provider returned here for an hour
    // and hand back an id: the contribution is built from this copy, never
    // from numbers the browser posts.
    let importId: string | undefined;
    if (report.sessions.length >= 2 && process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        importId = randomBytes(16).toString('hex');
        const kv = await getKv();
        await kv.set(
          lmImportKey(importId),
          JSON.stringify({ provider: report.provider, sessions: report.sessions }),
          { ex: 3600 }
        );
      } catch (err) {
        importId = undefined;
        console.warn('Could not hold the import for contribution (non-fatal):', err);
      }
    }
    return NextResponse.json({
      provider: report.provider,
      providerLabel: report.providerLabel,
      multi,
      importId,
      sessions,
      // Single-session links pre-fill immediately; multi-session links wait for
      // the user to pick.
      prefill: multi ? null : sessions[0].prefill,
    });
  } catch (err) {
    if (err instanceof LmError) {
      const status =
        err.code === 'unsupported' ? 422 : err.code === 'not-found' ? 404 : err.code === 'unavailable' ? 503 : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error('lm-import error:', err);
    return NextResponse.json(
      { error: `Could not read that link. Supported: ${supportedProviderLabels().join(', ')}.` },
      { status: 500 }
    );
  }
}
