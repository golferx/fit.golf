import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { importLmUrl, sessionToPrefill, learnableSessions, LmError, supportedProviderLabels, lmImportKey } from '@/lib/lmImport';
import { parseForesightCsv, MAX_CSV_CHARS } from '@/lib/foresightCsv';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { getKv } from '@/lib/kv';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Launch-monitor import, from a report link or an exported file.
 *
 *   POST { url } or { csv } → { provider, providerLabel, multi, importId?, sessions[], prefill? }
 *
 * Paste a shared launch-monitor report link (TrackMan today) and get the same
 * pre-fill the PDF upload produces — but easier. Single-session links return a
 * `prefill` directly; multi-session links return the `sessions` list so the
 * client can ask "which one is your swing?" before pre-filling.
 *
 * `csv` is the text of a Foresight export (foresightCsv.ts). It is read here,
 * by code, and never stored: only the session averages go further.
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
  let csv: unknown;
  try {
    ({ url, csv } = await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const isFile = csv !== undefined;
  if (isFile) {
    if (typeof csv !== 'string' || csv.length === 0 || csv.length > MAX_CSV_CHARS) {
      return NextResponse.json({ error: 'That file is empty or too large to read.' }, { status: 400 });
    }
  } else if (typeof url !== 'string' || url.length === 0 || url.length > 2000) {
    return NextResponse.json({ error: 'Paste a launch-monitor report link.' }, { status: 400 });
  }

  try {
    const report = isFile ? parseForesightCsv(csv as string) : await importLmUrl(url as string);
    const multi = report.sessions.length > 1;
    // Attach a ready-to-apply prefill to every session so the client picker is
    // a one-click choice (no client-side re-mapping).
    const sessions = report.sessions.map((s) => ({ ...s, prefill: sessionToPrefill(s, report) }));
    // A multi-session shootout can be contributed to the learning log once
    // the user consents. Keep the sessions read here for an hour and hand back
    // an id: the contribution is built from this copy.
    let importId: string | undefined;
    const shareable = isFile ? learnableSessions(report.sessions) : report.sessions;
    if (shareable.length >= 2 && process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        importId = randomBytes(16).toString('hex');
        const kv = await getKv();
        await kv.set(
          lmImportKey(importId),
          JSON.stringify({ provider: report.provider, sessions: shareable }),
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
      { error: isFile ? 'Could not read that file.' : `Could not read that link. Supported: ${supportedProviderLabels().join(', ')}.` },
      { status: 500 }
    );
  }
}
