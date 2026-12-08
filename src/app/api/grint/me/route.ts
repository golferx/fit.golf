import { NextRequest, NextResponse } from 'next/server';
import {
  loadTokens,
  saveTokens,
  grintFetch,
  normaliseEquipment,
  GRINT_API_VERSION as V,
  type GrintTokens,
  type NormalisedGrintEquipment,
} from '@/lib/grint';
import {
  buildGrintPrefill,
  normaliseRounds,
  normaliseScorecardHoles,
  analyseDrivingFromHoles,
  inferDrivingFromAggregates,
  type NormalisedRound,
  type ScorecardRound,
  type DrivingDifficulty,
} from '@/lib/grintMapping';
import headsDb from '@/lib/heads.json';

export const dynamic = 'force-dynamic';

/**
 * Returns the connected Grint user's profile + equipment + recent round
 * history mapped into our intake-form prefill shape.
 *
 *   GET /api/grint/me
 *
 * Response (200, connected):
 *   {
 *     connected: true,
 *     profile: { userId, firstName, lastName, handicapIndex, country, raw? },
 *     equipment: { hand, driver, fullList },
 *     prefill: {
 *       handicap, handicapIndexRaw, dexterity,
 *       currentDriver, currentDriverId, currentDriverConfidence,
 *       signals: { trend, consistency, avgFairwayPct, ... },
 *       rationaleSnippet: "Verified handicap index: 8.4 (from The Grint). ..."
 *     }
 *   }
 *
 * Response (200, not connected):
 *   { connected: false }
 */
export async function GET(req: NextRequest) {
  const grintSessionId = req.cookies.get('grint_session')?.value;
  if (!grintSessionId) return NextResponse.json({ connected: false });

  const tokens = await loadTokens(grintSessionId);
  if (!tokens) return NextResponse.json({ connected: false });

  try {
    let workingTokens: GrintTokens = tokens;

    // 1. Profile
    const profileRes = await grintFetch<{ data?: Record<string, unknown> }>(
      `/${V}/users/current`,
      workingTokens
    );
    if (profileRes.updatedTokens) workingTokens = profileRes.updatedTokens;
    const profileRaw = (profileRes.data?.data ?? {}) as Record<string, unknown>;
    const userId = (profileRaw.user_id ?? workingTokens.grintUserId) as string | number | undefined;

    // 2. Equipment + rounds (parallel — both depend only on userId)
    let rawRounds: Awaited<ReturnType<typeof fetchRecentRounds>>['rawRounds'] = [];
    const [equipment, rounds] = await Promise.all([
      fetchEquipment(workingTokens, userId).then((r) => {
        if (r.updatedTokens) workingTokens = r.updatedTokens;
        return r.equipment;
      }),
      fetchRecentRounds(workingTokens, userId).then((r) => {
        if (r.updatedTokens) workingTokens = r.updatedTokens;
        rawRounds = r.rawRounds;
        return r.rounds;
      }),
    ]);

    // 3. Driving signal from per-hole scorecards. Demo-safe: only fetches
    // scorecards for shot-tracked rounds (none in sandbox → zero calls).
    let drivingDifficulty: DrivingDifficulty = 'unknown';
    let perHoleDataAvailable = false;
    try {
      const driving = await deriveDrivingSignal(workingTokens, rawRounds);
      if (driving.updatedTokens) workingTokens = driving.updatedTokens;
      drivingDifficulty = driving.difficulty;
      perHoleDataAvailable = driving.perHoleDataAvailable;
    } catch (err) {
      console.warn('Grint driving-signal derivation failed (non-fatal):', err);
    }

    // Persist refreshed tokens if any retry happened
    if (workingTokens !== tokens) {
      workingTokens.grintUserId = userId ?? workingTokens.grintUserId;
      await saveTokens(grintSessionId, workingTokens);
    }

    // Build the prefill bundle the client / engine will consume. Note:
    // Grint returns `handicap` as an array of records (one per convention),
    // not a scalar — pass the raw shape and let extractHandicapIndex pick
    // the default entry.
    const prefill = buildGrintPrefill({
      profile: {
        handicap_index: profileRaw.handicap_index as number | string | null,
        handicap: profileRaw.handicap as number | string | null | unknown[],
      },
      equipment,
      rounds,
      headsDb: { heads: headsDb.heads as { id: string; brand: string; model: string }[] },
    });

    // If per-hole scorecards weren't available but aggregate stats are,
    // try to infer driving difficulty from fairway%/GIR%. Common case:
    // most TheGrint users enter scorecards but don't shot-track. This
    // skips the manual "where do your big numbers start?" question when
    // we already have a strong signal.
    if (drivingDifficulty === 'unknown') {
      const inferred = inferDrivingFromAggregates(
        prefill.signals.avgFairwayPct ?? null,
        prefill.signals.avgGirPct ?? null,
        prefill.signals.trackedRoundCount ?? 0
      );
      if (inferred !== 'unknown') {
        drivingDifficulty = inferred;
        // Signal that we DID derive driving difficulty (just from aggregates
        // rather than per-hole). The client uses this to skip the manual
        // question and show the derived note.
        perHoleDataAvailable = true;
      }
    }

    // Build the GrintSignals payload the client forwards verbatim to
    // /api/recommend. Only the typed fields the engine accepts.
    const grintSignals = {
      source: 'thegrint' as const,
      forgivenessHint: prefill.signals.forgivenessHint,
      consistency: prefill.signals.consistency,
      trend: prefill.signals.trend,
      drivingDifficulty,
      handicapIndexRaw: prefill.handicapIndexRaw ?? null,
      rationaleSnippet: prefill.rationaleSnippet,
    };

    return NextResponse.json({
      connected: true,
      profile: {
        userId,
        firstName: profileRaw.first_name ?? null,
        lastName: profileRaw.last_name ?? null,
        // Surface the parsed numeric handicap index (not the raw array)
        // so client code can render it without re-parsing
        handicapIndex: prefill.handicapIndexRaw,
        handicapDetail: prefill.handicapDetail ?? null,
        country: profileRaw.country ?? null,
        avatarUrl: (profileRaw.image_profile as string | null) ?? null,
        raw: process.env.NODE_ENV !== 'production' ? profileRaw : undefined,
      },
      equipment,
      prefill,
      grintSignals,
      // Tells the client whether per-hole driving data was found. When
      // false, the demo flow asks the manual "where do your big numbers
      // start?" question instead.
      perHoleDataAvailable,
    });
  } catch (err) {
    console.error('Grint /me error:', err);
    return NextResponse.json(
      { connected: false, error: 'fetch_failed' },
      { status: 500 }
    );
  }
}

async function fetchEquipment(
  tokens: GrintTokens,
  userId: string | number | undefined
): Promise<{ equipment: NormalisedGrintEquipment | null; raw?: unknown; updatedTokens?: GrintTokens }> {
  if (userId === undefined) return { equipment: null };
  try {
    const res = await grintFetch<Parameters<typeof normaliseEquipment>[0]>(
      `/${V}/equipments/users/${userId}`,
      tokens
    );
    return { equipment: normaliseEquipment(res.data), raw: res.data, updatedTokens: res.updatedTokens };
  } catch (err) {
    console.warn('Grint equipment lookup failed (non-fatal):', err);
    return { equipment: null };
  }
}

interface RawRound {
  score_id?: string | number;
  has_shots?: boolean;
  [key: string]: unknown;
}

async function fetchRecentRounds(
  tokens: GrintTokens,
  userId: string | number | undefined
): Promise<{ rounds: NormalisedRound[]; rawRounds: RawRound[]; updatedTokens?: GrintTokens }> {
  if (userId === undefined) return { rounds: [], rawRounds: [] };
  try {
    // Pull the most recent 20 rounds — enough for trend + consistency analysis
    // without burning rate limit. round_type=0 means all round types.
    const res = await grintFetch<{ data?: unknown[] }>(
      `/${V}/scoring/history?round_type=0&limit=20&page=1&order=DESC&order_by=date`,
      tokens
    );
    const raw = (res.data?.data ?? []) as RawRound[];
    return {
      rounds: normaliseRounds(raw as Parameters<typeof normaliseRounds>[0]),
      rawRounds: raw,
      updatedTokens: res.updatedTokens,
    };
  } catch (err) {
    console.warn('Grint scoring history fetch failed (non-fatal):', err);
    return { rounds: [], rawRounds: [] };
  }
}

/**
 * Derive the driving-difficulty signal from per-hole scorecards.
 *
 * Demo-safe: we ONLY fetch scorecards for rounds the user actually
 * shot-tracked (has_shots === true), capped at the 5 most recent. In the
 * sandbox (no shot-tracked rounds) this fires ZERO extra API calls — so
 * during the live Grint demo we won't spam their scorecard endpoint with
 * speculative requests. For real shot-tracking users it attempts the
 * fetch and derives the signal.
 *
 * NOTE: the scorecard-detail endpoint takes `live_score_id`; scoring
 * history returns `score_id`. We pass score_id as a best guess — this
 * needs validation with a real shot-tracking user. Any failure falls
 * back cleanly to { difficulty: 'unknown', perHoleDataAvailable: false },
 * which routes the client to the manual question.
 */
async function deriveDrivingSignal(
  tokens: GrintTokens,
  rawRounds: RawRound[]
): Promise<{ difficulty: DrivingDifficulty; perHoleDataAvailable: boolean; updatedTokens?: GrintTokens }> {
  const shotRounds = rawRounds.filter((r) => r.has_shots === true).slice(0, 5);
  if (shotRounds.length === 0) {
    return { difficulty: 'unknown', perHoleDataAvailable: false };
  }

  let workingTokens = tokens;
  const scorecardRounds: ScorecardRound[] = [];

  for (const r of shotRounds) {
    if (r.score_id === undefined) continue;
    try {
      const res = await grintFetch<{ data?: { holes?: unknown[] } | unknown[] }>(
        `/${V}/scorecards?live_score_id=${encodeURIComponent(String(r.score_id))}`,
        workingTokens
      );
      if (res.updatedTokens) workingTokens = res.updatedTokens;
      // The scorecard detail may return { data: { holes: [...] } } or a
      // flatter shape — handle both defensively.
      const body = res.data?.data as { holes?: unknown[] } | undefined;
      const rawHoles = (body?.holes ?? []) as Parameters<typeof normaliseScorecardHoles>[0];
      if (rawHoles.length > 0) {
        scorecardRounds.push({ holes: normaliseScorecardHoles(rawHoles) });
      }
    } catch (err) {
      console.warn('Grint scorecard fetch failed (non-fatal):', err);
    }
  }

  if (scorecardRounds.length === 0) {
    return { difficulty: 'unknown', perHoleDataAvailable: false, updatedTokens: workingTokens };
  }

  const signal = analyseDrivingFromHoles(scorecardRounds);
  return {
    difficulty: signal.difficulty,
    perHoleDataAvailable: signal.difficulty !== 'unknown',
    updatedTokens: workingTokens,
  };
}
