import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { AI_EFFORT, AI_MAX_TOKENS, AI_MODEL } from '@/lib/aiModel';
import {
  fitTopSlot,
  fitSecondarySlots,
  fitLongIronSlot,
  carryAnchors,
  driverCarryFor,
  woodNameFromLoft,
  hybridNameFromLoft,
  type TopSlotFit,
  type SecondarySlotsResult,
  type LongIronSlotFit,
} from '@/lib/bagFitter';
import {
  isPlausibleCarry,
  assessGap,
  type GapPosition,
  type GapVerdict,
  type KnownCarries,
} from '@/lib/bagGapping';
import { buildBagRationalePrompt } from '@/lib/bagRationalePrompt';
import { buildBagAffiliatesMap } from '@/lib/bagAffiliates';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import type { ClubPick } from '@/lib/bagFitter';
import type { SwingProfile } from '@/lib/types';

// Lazy-init Anthropic client so the module doesn't crash on import if the
// key is missing. Same pattern as /api/recommend.
let _client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

/**
 * Top-of-bag fitting endpoint. Mirrors /api/recommend's architecture so the
 * two flows stay structurally identical:
 *
 *   1. Rate-limit by IP (same 20/min budget as the driver flow)
 *   2. Validate the SwingProfile (speed is the gate)
 *   3. Run all three bag-fitter engine chunks server-side
 *   4. Build the result envelope — slots include both decision text and
 *      ranked picks so the client just renders, never re-derives
 *   5. Write the AI explanation (rationale) from the result envelope, if the
 *      AI key is set — non-fatal: picks render without it
 *   6. Map each pick's club id to its tracked 2nd Swing link (affiliates)
 *   7. Return { result, rationale, affiliates }
 *
 * Picks are returned with their full ClubEntry payload (not just the id)
 * so the client doesn't need to ship clubs.json + look up details. Same
 * pattern as /api/recommend returning full head/shaft objects rather than
 * ids.
 *
 * Why server-side instead of pure client? Three reasons mirror the driver
 * flow's choices: (1) keeps the catalog + rules off the user's machine
 * (lighter bundle), (2) gives us a place to write
 * the bag-session to KV for analytics + crowd-sourcing, (3) keeps the AI
 * key server-side for the rationale call.
 */

// Same upper bound as /api/recommend: the engine returns in milliseconds,
// the AI rationale call takes longer.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** One rung of the gapping ladder — the carry picture from driver down to
 *  the longest iron. Each rung is badged measured (player-reported) vs
 *  estimated (model) so the chart never passes an estimate off as data. */
export interface BagLadderRung {
  kind: 'driver' | 'top-slot' | 'filler' | 'longest-iron';
  /** Player-facing club name, e.g. "Driver", "4-wood (17°)", "4-hybrid (~22°)", "5-iron". */
  label: string;
  carry: number;
  /** Yards between this rung and the one above it (null on the driver). */
  gapBelowPrev: number | null;
  source: 'measured' | 'estimated';
  /** The player's reported carry for their CURRENT club in this slot, when
   *  it differs from the rung's own carry (e.g. filler slot annotated with
   *  their current mid wood/hybrid number). */
  reportedCarry?: number;
  /** When the carry is the player's own number for another club, converted
   *  to this club's loft: which club and number it came from. */
  carryFrom?: { club: string; loftDeg: number; carry: number };
  /** Position-aware verdict on gapBelowPrev (null on the driver rung).
   *  Tolerances differ by bag position — driver-to-top runs wide naturally;
   *  the gaps feeding the irons should be tightest. */
  gapVerdict?: GapVerdict;
  /** Short player-facing note attached to a flagged gap (overlap / wide).
   *  Healthy gaps carry no note. */
  gapNote?: string;
}

/** Plain-English verdict on the whole gapping picture, rendered as the
 *  summary line under the ladder. */
export interface GapSummary {
  overall: 'healthy' | 'attention';
  text: string;
}

export interface BagFitResult {
  /** Echoed back so the client can render "for a 100mph 12-handicap" header
   *  without re-deriving from the profile state. */
  profileSummary: {
    clubSpeedMph: number;
    handicap: string;
    topSlotUse: 'tee' | 'deck' | 'both';
    longIronPreference: 'forgiveness-first' | 'control-first' | 'versatile';
    driverCarry: number;
    /** What the distances are scaled from: the reported driver carry, the
     *  player's other reported carries, or their club speed. */
    distanceFrom: 'driver-carry' | 'your-carries' | 'club-speed';
    /** Echo of the player-reported carries so the results page can prefill
     *  its adjust-your-carries panel without holding the profile. */
    knownCarries?: KnownCarries;
  };
  topSlot: TopSlotFit;
  secondary: SecondarySlotsResult;
  longIron: LongIronSlotFit;
  /** The gapping ladder, driver → longest iron, gaps included. */
  ladder: BagLadderRung[];
  /** One-line plain-English verdict on the gapping picture. */
  gapSummary: GapSummary;
}

export interface BagFitResponse {
  result: BagFitResult;
  /** The AI explanation, or null when it couldn't be generated. */
  rationale: null | { headline: string; body: string };
  /** Tracked shop link per pick, keyed by club id. */
  affiliates: null | Record<string, { url: string; merchant: string; clickref?: string }>;
}

export async function POST(req: NextRequest) {
  try {
    // Rate limit: 20 requests per minute per IP (same budget as the driver
    // flow). The engine is cheap; the AI rationale call is not.
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 20, 60_000)) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    const { profile }: { profile: SwingProfile } = await req.json();

    if (!profile?.clubSpeedMph || profile.clubSpeedMph < 50 || profile.clubSpeedMph > 140) {
      return NextResponse.json(
        { error: 'Invalid profile data: club speed must be between 50 and 140 mph' },
        { status: 400 }
      );
    }

    // Run all three engine chunks. Order doesn't matter (each is independent
    // of the others except secondary, which needs the top slot's chosen
    // loft). fitSecondarySlots derives its top-slot carry from the actual
    // pick the top-slot fitter landed on, not from the raw decision target.
    const topSlot = fitTopSlot(profile);
    const secondary = fitSecondarySlots(profile, topSlot);
    const longIron = fitLongIronSlot(profile);

    const known = profile.knownCarries;
    const driverCarry = driverCarryFor(profile);
    const anchors = carryAnchors(profile);
    const distanceFrom: BagFitResult['profileSummary']['distanceFrom'] = isPlausibleCarry(known?.driverCarryYds)
      ? 'driver-carry'
      : anchors.top || anchors.iron
        ? 'your-carries'
        : 'club-speed';

    const ladder = buildLadder(driverCarry, topSlot, secondary, known);

    const result: BagFitResult = {
      profileSummary: {
        clubSpeedMph: profile.clubSpeedMph,
        handicap: profile.handicap ?? 'unknown',
        topSlotUse: profile.topSlotUse ?? 'both',
        longIronPreference: profile.longIronPreference ?? 'versatile',
        driverCarry,
        distanceFrom,
        knownCarries: known,
      },
      topSlot,
      secondary,
      longIron,
      ladder,
      gapSummary: buildGapSummary(ladder, secondary),
    };

    // Generate the LLM rationale. Non-fatal: if Claude is unavailable or
    // the API key is missing, we fall back to null and the UI just skips
    // the rationale band — picks still render. Same pattern as
    // /api/recommend's rationale handling.
    let rationale: BagFitResponse['rationale'] = null;
    if (process.env.ANTHROPIC_API_KEY) {
      try {
        const { systemPrompt, userMessage } = buildBagRationalePrompt({ result });
        const client = getClient();
        const aiResponse = await client.messages.create({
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
        const text = aiResponse.content
          .filter((b) => b.type === 'text')
          .map((b) => (b as { type: 'text'; text: string }).text)
          .join('');
        const clean = text.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(clean);
        if (typeof parsed?.headline === 'string' && typeof parsed?.body === 'string') {
          rationale = { headline: parsed.headline, body: parsed.body };
        }
      } catch (rationaleErr) {
        // Don't fail the request on rationale errors — the picks are the
        // primary value. Log so we can spot a misbehaving prompt or API.
        console.error('Bag rationale generation failed (non-fatal):', rationaleErr);
      }
    }

    // Build the per-pick affiliate map. Every unique club that appears in
    // any pick across the 3 chunks gets a tracked 2nd Swing URL keyed by
    // club.id. Reuses the same affiliateLinks helpers as the driver flow
    // so the Awin wrapping (merchantId 95935, clickref SubID, affiliate
    // ID from NEXT_PUBLIC_AWIN_AFFID) stays consistent across products.
    const affiliates = buildBagAffiliatesMap(result);

    const response: BagFitResponse = {
      result,
      rationale,
      affiliates,
    };

    return NextResponse.json(response);
  } catch (err) {
    console.error('Bag-fit error:', err);
    return NextResponse.json(
      { error: 'The bag fitting failed. Please try again.' },
      { status: 500 }
    );
  }
}

/**
 * Assemble the gapping ladder from the engine output. Carries come straight
 * from the chunks (which already prefer player-reported anchors); this
 * function only labels the rungs, badges measured vs estimated, and computes
 * the rung-to-rung gaps the UI highlights.
 */
function buildLadder(
  driverCarry: number,
  topSlot: TopSlotFit,
  secondary: SecondarySlotsResult,
  known: KnownCarries | undefined
): BagLadderRung[] {
  const rungs: BagLadderRung[] = [];

  rungs.push({
    kind: 'driver',
    label: 'Driver',
    carry: driverCarry,
    gapBelowPrev: null,
    source: isPlausibleCarry(known?.driverCarryYds) ? 'measured' : 'estimated',
  });

  // Top slot — label from the decision; carry from the secondary chunk's
  // anchor (which already prefers the player's reported top-slot carry).
  const topPrimary = topSlot.primaryPicks[0];
  const topLoft = topPrimary
    ? topPrimary.stampedLoft + topPrimary.adjustment
    : topSlot.decision.targetLoftPrimary;
  const topLabel =
    topSlot.decision.primary === 'mini-driver'
      ? `Mini-driver (${topLoft}°)`
      : `${capitalize(topSlot.decision.fwClass || woodNameFromLoft(topLoft))} (${topLoft}°)`;
  // 'measured' only when the reported carry is for this very club; a carry
  // converted from the player's current club says which club it came from,
  // and a carry that couldn't be placed (no loft or type) rides along.
  const from = secondary.topSlotCarryFrom;
  rungs.push({
    kind: 'top-slot',
    label: topLabel,
    carry: secondary.topSlotCarry,
    gapBelowPrev: null,
    source: from?.kind === 'reported' ? 'measured' : 'estimated',
    carryFrom: from?.kind === 'converted' ? { club: from.club, loftDeg: from.loftDeg, carry: from.carry } : undefined,
    reportedCarry:
      from?.kind === 'estimated' && isPlausibleCarry(known?.topSlotCarryYds) ? known!.topSlotCarryYds : undefined,
  });

  // Filler slots — recommended clubs, so the carry is always the model's
  // target; the player's current mid-club carry rides along as annotation.
  for (const slot of secondary.slots) {
    const name =
      slot.decision.type === 'fairway-wood'
        ? woodNameFromLoft(slot.decision.targetLoft)
        : hybridNameFromLoft(slot.decision.targetLoft);
    rungs.push({
      kind: 'filler',
      label: `${capitalize(name)} (~${slot.decision.targetLoft}°)`,
      carry: slot.decision.targetCarry,
      gapBelowPrev: null,
      source: 'estimated',
      reportedCarry: isPlausibleCarry(known?.midCarryYds) ? known!.midCarryYds : undefined,
    });
  }

  rungs.push({
    kind: 'longest-iron',
    label: capitalize(secondary.longestIron.label),
    carry: secondary.longestIron.carry,
    gapBelowPrev: null,
    source: isPlausibleCarry(known?.longestIronCarryYds) ? 'measured' : 'estimated',
  });

  for (let i = 1; i < rungs.length; i++) {
    const gap = rungs[i - 1].carry - rungs[i].carry;
    rungs[i].gapBelowPrev = gap;
    rungs[i].gapVerdict = assessGap(gap, gapPositionFor(rungs[i].kind));
    rungs[i].gapNote = gapNoteFor(rungs[i], rungs[i - 1], secondary);
  }
  return rungs;
}

/** Which tolerance band applies to the gap ABOVE a rung of this kind. */
function gapPositionFor(kind: BagLadderRung['kind']): GapPosition {
  if (kind === 'top-slot') return 'driver-to-top';
  if (kind === 'longest-iron') return 'into-irons';
  return 'mid-bag';
}

/**
 * Player-facing note for a flagged gap. Healthy/tight gaps get none.
 *
 * Overlap only reads as a finding when at least one of the two adjacent
 * carries is MEASURED — the model spaces estimates evenly by construction,
 * so an estimated "overlap" would be our artifact, not their bag problem.
 */
function gapNoteFor(
  rung: BagLadderRung,
  above: BagLadderRung,
  secondary: SecondarySlotsResult
): string | undefined {
  const verdict = rung.gapVerdict;
  if (verdict === 'overlap') {
    const anyMeasured = rung.source === 'measured' || above.source === 'measured';
    if (!anyMeasured) return undefined;
    return (
      `${above.label} and ${rung.label} carry within a few yards of each other — ` +
      `two clubs doing one job. Strengthening or weakening one of their lofts spreads them out, ` +
      `or dropping one frees a slot you could spend lower in the bag.`
    );
  }
  if (verdict === 'wide') {
    if (rung.kind === 'top-slot') {
      return (
        `A big step down from the driver. If full ${rung.label.toLowerCase()} shots ` +
        `come up well short of your driver, a stronger loft (or a mini-driver) closes it.`
      );
    }
    // Mid-bag / into-irons wide gap — the 14-club squeeze. Point at the
    // two-filler option when the engine computed one.
    return secondary.expandedOption
      ? `This is the 14-club squeeze: one filler can't cover this span evenly. ` +
        `See the two-filler option below — it tightens this to ~${secondary.expandedOption.maxGapExpanded} yards ` +
        `at the cost of a 4th wedge.`
      : `Wider than the band for this position. A 14-club bag only leaves room for one club here — ` +
        `choosing lofts at the edges of their adjustment range can shave a few yards off this gap.`;
  }
  return undefined;
}

/**
 * The one-line verdict under the ladder. Priority: overlap (a wasted slot
 * is the most actionable finding) → wide gap → healthy.
 */
function buildGapSummary(
  ladder: BagLadderRung[],
  secondary: SecondarySlotsResult
): GapSummary {
  const flagged = ladder.filter((r) => r.gapNote !== undefined);
  const overlaps = flagged.filter((r) => r.gapVerdict === 'overlap');
  const wides = flagged.filter((r) => r.gapVerdict === 'wide');

  if (overlaps.length > 0) {
    return {
      overall: 'attention',
      text:
        `Your reported carries show overlapping clubs — see the flagged gap${overlaps.length > 1 ? 's' : ''} below. ` +
        `Freeing that slot is usually worth more than any new club.`,
    };
  }
  if (wides.length > 0) {
    return {
      overall: 'attention',
      text: secondary.expandedOption
        ? `One gap runs wide — that's the 14-club trade-off, not a fitting miss. ` +
          `The two-filler option below shows what closing it costs.`
        : `One gap runs wide for your distances. The notes below show where, and what would close it.`,
    };
  }
  const warns = ladder.filter((r) => r.gapVerdict === 'warn' || r.gapVerdict === 'tight');
  if (warns.length > 0) {
    return {
      overall: 'healthy',
      text: `Your gaps are workable: a couple sit just outside their band, but none needs a different club.`,
    };
  }
  return {
    overall: 'healthy',
    text: `Every step down the bag is inside the band for its position.`,
  };
}

function capitalize(s: string): string {
  return s.replace(/^./, (c) => c.toUpperCase());
}
