import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { AI_EFFORT, AI_MAX_TOKENS, AI_MODEL } from '@/lib/aiModel';
import { getSpeedBand } from '@/lib/fittingEngine';
import { runEngine } from '@/lib/driverFit';
import { getAllObservations, aggregateLearning } from '@/lib/fittingObservations';
import { getCohortKey, getCohortStats, computeCrowdPrior, isSessionId, recordServedFit } from '@/lib/crowd';
import { buildRationalePrompt } from '@/lib/rationalePrompt';
import { checkRateLimit, checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import type { SwingProfile, Rationale, GrintSignals } from '@/lib/types';

// Import databases server-side only
import headsDb from '@/lib/heads.json';
import shaftsDb from '@/lib/shafts.json';
import stockShaftsDb from '@/lib/stockShafts.json';
import ballsDb from '@/lib/golfBalls.json';

// The rationale generation (Sonnet, up to 2000 tokens) can run 10–25s.
// Without an explicit maxDuration the route uses Vercel's short default
// and can time out mid-generation. Give it headroom.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

// Lazy-init so the module doesn't crash if the key is missing at import time
let _client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { error: 'Service configuration error. Please contact support.' },
        { status: 503 }
      );
    }

    // Rate limit: 20 requests per minute per IP
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 20, 60_000)) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    // Shared across server instances: each fitting can call the AI, so cap
    // what one address can run (60 an hour).
    if (!(await checkSharedRateLimit(`recommend-ip:${ip}`, 60, 3_600))) {
      return NextResponse.json(
        { error: 'Too many fittings in a short time. Please try again later.' },
        { status: 429 }
      );
    }

    const {
      profile,
      grintSignals,
      sessionId,
    }: { profile: SwingProfile; grintSignals?: GrintSignals; sessionId?: unknown } = await req.json();

    if (!profile?.clubSpeedMph) {
      return NextResponse.json({ error: 'Invalid profile data' }, { status: 400 });
    }

    // Sanitise grintSignals — accept only the typed shape we expect, with
    // the source label locked. Client-supplied signals can bias only the
    // requesting user's own recommendation; engine adjustments are capped
    // (~±15) so they nudge but never override LM-driven scoring.
    const safeSignals: GrintSignals | undefined =
      grintSignals && grintSignals.source === 'thegrint'
        ? {
            source: 'thegrint',
            forgivenessHint:
              grintSignals.forgivenessHint === 'high' ||
              grintSignals.forgivenessHint === 'medium' ||
              grintSignals.forgivenessHint === 'neutral'
                ? grintSignals.forgivenessHint
                : 'neutral',
            consistency:
              grintSignals.consistency === 'erratic' ||
              grintSignals.consistency === 'consistent'
                ? grintSignals.consistency
                : 'unknown',
            trend:
              grintSignals.trend === 'improving' ||
              grintSignals.trend === 'declining' ||
              grintSignals.trend === 'stable'
                ? grintSignals.trend
                : 'unknown',
            drivingDifficulty:
              grintSignals.drivingDifficulty === 'tee-game-weakness' ||
              grintSignals.drivingDifficulty === 'neutral'
                ? grintSignals.drivingDifficulty
                : 'unknown',
            handicapIndexRaw:
              typeof grintSignals.handicapIndexRaw === 'number'
                ? grintSignals.handicapIndexRaw
                : null,
            rationaleSnippet:
              typeof grintSignals.rationaleSnippet === 'string'
                ? grintSignals.rationaleSnippet.slice(0, 1500)
                : undefined,
          }
        : undefined;

    // Crowd prior — what golfers in this cohort actually rated helpful /
    // bought. Best-effort + gated (no-op until the cohort is established),
    // so a KV hiccup or a cold cohort simply yields no nudge.
    let crowdPrior: Record<string, number> | undefined;
    try {
      const stats = await getCohortStats(getCohortKey(profile));
      crowdPrior = computeCrowdPrior(stats);
    } catch (priorErr) {
      console.warn('Crowd prior unavailable (non-fatal):', priorErr);
    }

    // Learned priors (fitting-observation log) → shift the loft targets for this
    // player's speed band. Best-effort; a learning failure must never break a fit.
    let learned: { spinShift: number; launchShift: number; descentShift: number } | undefined;
    try {
      const priors = aggregateLearning(await getAllObservations());
      const band = getSpeedBand(profile.clubSpeedMph);
      const bp = priors.bySpeedBand[band] ?? priors.byClass?.driver; // band-specific, else overall driver
      if (bp && bp.confidence > 0) {
        learned = {
          spinShift: Math.round(bp.spinOffset * bp.confidence),
          launchShift: +(bp.launchOffset * bp.confidence).toFixed(2),
          descentShift: +((bp.descentOffset ?? 0) * (bp.descentConfidence ?? 0)).toFixed(2),
        };
      }
    } catch (learnErr) {
      console.warn('Learned priors unavailable (non-fatal):', learnErr);
    }

    // Run fitting engine
    const recommendation = runEngine(
      profile,
      headsDb as unknown as Parameters<typeof runEngine>[1],
      shaftsDb as unknown as Parameters<typeof runEngine>[2],
      stockShaftsDb as unknown as Parameters<typeof runEngine>[3],
      ballsDb as unknown as Parameters<typeof runEngine>[4],
      safeSignals,
      crowdPrior,
      learned
    );

    // Record what was served, so the fitting counter and ratings for this
    // session count the server's cohort and #1 head, never the browser's.
    const topHeadId = recommendation.topHeads?.[0]?.id;
    if (isSessionId(sessionId) && topHeadId && process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        await recordServedFit(sessionId, { cohortKey: getCohortKey(profile), topHeadId, at: new Date().toISOString() });
      } catch (err) {
        console.warn('Could not record the served fit (non-fatal):', err);
      }
    }

    // Generate AI rationale with prompt caching
    let rationale: Rationale | null = null;
    try {
      const { systemPrompt, userMessage } = buildRationalePrompt(
        profile,
        recommendation,
        safeSignals
      );
      const client = getClient();

      const response = await client.messages.create({
        model: AI_MODEL,
        max_tokens: AI_MAX_TOKENS,
        output_config: AI_EFFORT,
        system: [
          {
            type: 'text',
            text: systemPrompt,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [{ role: 'user', content: userMessage }],
      });

      const text = response.content
        .filter((b) => b.type === 'text')
        .map((b) => (b as { type: 'text'; text: string }).text)
        .join('');

      const clean = text.replace(/```json|```/g, '').trim();
      rationale = JSON.parse(clean);
    } catch (rationaleError) {
      console.error('Rationale generation failed (non-fatal):', rationaleError);
      // Continue without rationale — results still render with fallback text
    }

    return NextResponse.json({ recommendation, rationale });
  } catch (error) {
    console.error('Recommend API error:', error);

    const apiError = error as { status?: number; error?: { error?: { message?: string } } };
    if (apiError?.status === 400 && apiError?.error?.error?.message?.includes('credit balance')) {
      return NextResponse.json(
        { error: 'The AI service is temporarily unavailable. Please try again later.' },
        { status: 503 }
      );
    }
    if (apiError?.status === 429) {
      return NextResponse.json(
        { error: 'The AI service is experiencing high demand. Please wait a moment and try again.' },
        { status: 503 }
      );
    }

    return NextResponse.json(
      { error: 'Internal server error. Please try again.' },
      { status: 500 }
    );
  }
}
