import { NextRequest, NextResponse } from 'next/server';
import { isOwnerRequest } from '@/lib/ownerAuth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { importLmUrl, LmError } from '@/lib/lmImport';
import { clubClassFromTrackman, type ClubClass } from '@/lib/clubModels';
import {
  analyzeFitting,
  analyzeApproachFitting,
  aggregate,
  type MeasuredFitting,
  type MeasuredHeadSession,
} from '@/lib/measuredFit';
import { getAllObservations, aggregateLearning } from '@/lib/fittingObservations';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Owner-only: analyze a launch-monitor link — the closing of the learning loop.
 * It imports the report, routes it to the DRIVER analyzer (which
 * consumes the CURRENT learned priors from the observation log) or the APPROACH
 * analyzer (per-class green-holding windows), and returns the readout plus the
 * priors that were applied — so the correction the loop has learned visibly
 * moves the output. Owner-gated: it is an owner tool, not part of the public fitting.
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  if (!checkRateLimit(`fit-analyze:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });
  }
  if (!(await isOwnerRequest())) {
    return NextResponse.json({ error: 'Owner sign-in required.' }, { status: 401 });
  }

  let url = '';
  try {
    url = String((await req.json()).url ?? '');
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  let report;
  try {
    report = await importLmUrl(url);
  } catch (e) {
    if (e instanceof LmError) return NextResponse.json({ error: e.message, code: e.code }, { status: 422 });
    return NextResponse.json({ error: 'Could not read that link.' }, { status: 502 });
  }

  const heads: MeasuredHeadSession[] = report.sessions.map((s) => ({
    tag: s.label,
    clubClass: clubClassFromTrackman(s.club),
    summary: {
      n: s.n,
      avg: {
        clubSpeed: s.avg.clubSpeedMph ?? 0,
        ballSpeed: s.avg.ballSpeedMph ?? 0,
        smash: s.avg.smashFactor ?? 0,
        carry: s.avg.carryYds ?? 0,
        total: s.avg.totalYds ?? 0,
        spin: s.avg.spinRpm ?? 0,
        launchAngle: s.avg.launchDeg ?? 0,
        attackAngle: s.avg.attackDeg,
        landingAngleDeg: s.avg.landingAngleDeg,
        apexFt: s.avg.apexFt,
      },
    },
  }));
  const fitting: MeasuredFitting = { heads };

  // Dominant club class decides which model runs.
  const counts: Record<string, number> = {};
  for (const h of heads) counts[h.clubClass ?? 'unknown'] = (counts[h.clubClass ?? 'unknown'] ?? 0) + 1;
  const dominant = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown') as ClubClass;

  // Load what the loop has learned so far and apply it to the driver analysis.
  const priors = aggregateLearning(await getAllObservations());

  if (dominant === 'driver') {
    const readout = analyzeFitting(fitting, priors);
    return NextResponse.json({
      mode: 'driver',
      dominant,
      readout,
      priorsApplied: { spinOffset: priors.spinOffset, launchOffset: priors.launchOffset, confidence: priors.confidence, nOptima: priors.nOptima },
    });
  }

  // Per-class learned window shifts (offset × confidence) — activates the
  // fw/hybrid/iron approach models the same way the driver priors work above.
  const learnedByClass: Partial<Record<ClubClass, { spinShift: number; launchShift: number; confidence: number }>> = {};
  for (const [cc, cp] of Object.entries(priors.byClass)) {
    learnedByClass[cc as ClubClass] = {
      spinShift: Math.round(cp.spinOffset * cp.confidence),
      launchShift: +(cp.launchOffset * cp.confidence).toFixed(2),
      confidence: cp.confidence,
    };
  }
  const readout = analyzeApproachFitting(fitting, learnedByClass);
  // Surface the raw class mix so the owner sees what was analyzed.
  const byClass = heads.map((h) => ({ tag: h.tag, clubClass: h.clubClass, carry: +aggregate(h).avg.carry.toFixed(1) }));
  return NextResponse.json({ mode: 'approach', dominant, readout, byClass, priorsApplied: learnedByClass });
}
