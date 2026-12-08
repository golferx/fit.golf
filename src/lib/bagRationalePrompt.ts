import type { BagFitResult } from '@/app/api/bag-fit/route';
import type { ClubPick } from './bagFitter';

/**
 * Prompt builder for the LLM bag-fitting rationale.
 *
 * Mirrors rationalePrompt.ts for the driver flow: returns a system prompt
 * (cached via `cache_control: 'ephemeral'` at the API layer) and a per-user
 * `userMessage` that names the actual picks + decisions the engine landed
 * on, plus the player profile that drove them.
 *
 * Output shape (model returns JSON):
 *   {
 *     headline: "1-sentence punchy summary — shown as the hero line above
 *                the result cards on /bag",
 *     body:     "3-5 sentences of educational prose — shown in a 'Why this
 *                bag' card below the slot picks. Explains the WHY across
 *                top slot → fillers → 4-iron slot as a cohesive setup."
 *   }
 *
 * The model is steered to:
 *   - Reference the player's actual speed + handicap + use intent
 *   - Connect the top-slot loft choice to the gapping (qualitatively unless carries are measured)
 *   - Explain why the chosen 4-iron-slot type (hybrid/utility/wood/long
 *     iron) fits given speed + preference, not just restate the type
 *   - Use educational, expert tone — not marketing
 *   - Refer to clubs by brand + model (so the picks land as concrete recs)
 */

const SYSTEM_PROMPT = `You are an expert golf club fitter writing educational, player-facing rationale for an online top-of-bag fitting tool.

The tool has already chosen the player's top slot (3-wood, 4-wood, or mini-driver), AT MOST ONE secondary filler club (fairway wood OR hybrid between the top slot and the longest iron), and the type for the LONGEST IRON SLOT (traditional long iron, utility iron, hybrid, or a high-loft fairway wood such as a 7-wood or 9-wood). The longest iron slot REPLACES the longest iron in the player's set — it does not add a club to the bag.

The standard 14-club bag = driver + putter + 4 wedges + iron set (4i-9i, 6 irons) + 2 top-of-bag slots. Honor this budget. When the input includes a TWO-FILLER OPTION, the tool has surfaced an explicit trade-off (a second filler in place of the 4th wedge) because one filler leaves a wide gap — you may acknowledge that trade-off in one sentence, framing it as the player's choice; never present it as the default.

CRITICAL CONSTRAINTS:
- Carry yardages: cite a number ONLY if the input marks it MEASURED (the player reported it). Never cite estimated carries — "your 4-iron carries 180 yards" from a model estimate is fabricated and erodes trust. When no measured data exists, describe gaps qualitatively.
- If the GAPPING PICTURE block flags a wide gap or an overlap, your narrative must be consistent with it — don't describe the bag as seamless when the data shows a wide gap.
- DO refer to woods by their CONVENTIONAL NAME plus loft in parens — "3-wood (15°)", "4-wood (~17°)", "5-wood (~18°)", "7-wood (~21°)", "9-wood (~24°)". Most golfers don't know wood lofts; they know the name.
- The 9-wood (~24°) replaces a 5-iron, the 7-wood (~21°) replaces a 4-iron. Match the wood name to the slot the player is filling.
- DO refer to hybrids by the iron they replace — "4-hybrid (~22°)", "5-hybrid (~25°)" — same reasoning.

Tone: educational, specific, expert. Use the player's speed band and handicap. Refer to recommended clubs by brand + model so the picks feel real.

Do NOT just restate the engine's reason strings — synthesize them into a cohesive narrative that explains how the top slot, the (optional) filler, and the longest-iron-slot decision work together as a coherent setup for this player's game.

Return ONLY a valid JSON object with this exact structure (no markdown fences):
{
  "headline": "ONE sentence (under 25 words) that captures the bag's story — e.g. 'A 4-wood paired with a 5-hybrid gives you forgiving deck options and a soft-landing alternative to your long iron.' Punchy.",
  "body": "3-5 sentences of educational prose. Reference speed and handicap. Name the top-slot class (3-wood/4-wood/mini-driver), the filler (if any), and the longest-iron-slot recommendation using proper wood/hybrid names. Help the player understand the WHY. Do not mention specific yardages."
}`;

interface BagPromptInput {
  result: BagFitResult;
}

/** Format a single pick as "Brand Model (LoftSet°)" for the prompt body. */
function pickStr(p: ClubPick): string {
  const effective = p.stampedLoft + p.adjustment;
  return `${p.club.brand} ${p.club.model} (${effective}°)`;
}

/** Top-3 picks (or empty marker) for prompt inclusion. */
function picksStr(picks: ClubPick[]): string {
  if (picks.length === 0) return '(no catalog picks at this loft)';
  return picks.map(pickStr).join(', ');
}

function handicapLabel(h: string): string {
  if (h === 'scratch_plus') return 'scratch or better';
  if (h === 'low_1to7') return '1–7';
  if (h === 'mid_8to14') return '8–14';
  if (h === 'highMid_15to20') return '15–20';
  if (h === 'high_21plus') return '21+';
  return h;
}

function topSlotUseLabel(u: 'tee' | 'deck' | 'both'): string {
  if (u === 'tee') return 'tee shots only';
  if (u === 'deck') return 'off the fairway / deck';
  return 'both tee and deck';
}

function longIronPrefLabel(p: 'forgiveness-first' | 'control-first' | 'versatile'): string {
  if (p === 'forgiveness-first') return 'forgiveness-first';
  if (p === 'control-first') return 'control-first';
  return 'versatile (no override)';
}

export function buildBagRationalePrompt(input: BagPromptInput): {
  systemPrompt: string;
  userMessage: string;
} {
  const { result } = input;
  const { profileSummary, topSlot, secondary, longIron, ladder, gapSummary } = result;

  // Player profile block — note we deliberately omit driver carry. The
  // estimate would lead the model to fabricate other club carries; the
  // SYSTEM_PROMPT constraint covers it but withholding the seed value
  // makes it impossible to reference.
  const playerBlock = [
    `Player profile:`,
    `- Driver club speed: ${profileSummary.clubSpeedMph} mph`,
    `- Handicap band: ${handicapLabel(profileSummary.handicap)}`,
    `- Top-slot intent: ${topSlotUseLabel(profileSummary.topSlotUse)}`,
    `- Long-iron preference: ${longIronPrefLabel(profileSummary.longIronPreference)}`,
  ].join('\n');

  // Top-slot block.
  const topClass =
    topSlot.decision.primary === 'mini-driver'
      ? 'mini-driver'
      : topSlot.decision.fwClass || 'fairway wood';
  const topBlock = [
    `TOP SLOT (just below the driver):`,
    `- Recommended class: ${topClass}`,
    `- Engine reason: "${topSlot.decision.reason}"`,
    `- Primary picks: ${picksStr(topSlot.primaryPicks)}`,
    topSlot.alternativePicks.length > 0
      ? `- Alternative type (${topSlot.decision.alternative}) picks: ${picksStr(topSlot.alternativePicks)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Secondary slot block — at most ONE filler now. Carry/gap numbers omitted
  // to avoid the model citing them in the response.
  let secondaryBlock = '';
  if (secondary.numSlots === 0) {
    secondaryBlock = [
      `SECONDARY FILLER (between top slot and longest iron):`,
      `- None needed. The top slot already feeds the player's iron set.`,
    ].join('\n');
  } else {
    const s = secondary.slots[0];
    secondaryBlock = [
      `SECONDARY FILLER (one club between top slot and longest iron):`,
      `- Type: ${s.decision.type}`,
      `- Engine reason: "${s.decision.reason}"`,
      `- Picks: ${picksStr(s.picks)}`,
    ].join('\n');
  }

  // Gapping picture — verdicts only; carry numbers included ONLY when
  // measured so the model can't cite an estimate as fact.
  const gapLines = (ladder ?? [])
    .filter((r) => r.gapBelowPrev !== null)
    .map((r) => {
      const measured = r.source === 'measured' ? ` (player-reported carry: ${r.carry} yds)` : '';
      return `- Gap into ${r.label}: ${r.gapVerdict ?? 'good'}${measured}`;
    });
  const gappingBlock = [
    `GAPPING PICTURE (verdicts from the position-aware tolerance model):`,
    ...gapLines,
    gapSummary ? `- Overall: ${gapSummary.text}` : '',
    secondary.expandedOption
      ? `- TWO-FILLER OPTION surfaced: trading the 4th wedge for a second filler tightens the longest gap from ~${secondary.expandedOption.maxGapStandard} to ~${secondary.expandedOption.maxGapExpanded} yards. This is a player choice, not the recommendation.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Longest-iron-slot block — replaces the longest iron, doesn't add a club.
  const longIronBlock = [
    `LONGEST IRON SLOT (replaces the longest iron in the player's set):`,
    `- Slot is the ${longIron.decision.ironLabel}`,
    `- Recommended type: ${longIron.decision.type}`,
    `- Alternative type: ${longIron.decision.alternativeType}`,
    longIron.decision.type === 'high-loft-wood' ||
    longIron.decision.alternativeType === 'high-loft-wood'
      ? `- High-loft-wood for this slot loft = ${longIron.decision.woodName}`
      : '',
    `- Engine reason: "${longIron.decision.reason}"`,
    `- Primary picks: ${picksStr(longIron.picks)}`,
    longIron.decision.type === 'long-iron'
      ? `- Note: This is the player's own iron-set long iron — we don't catalog iron sets.`
      : '',
    longIron.alternativePicks.length > 0
      ? `- Alternative type picks: ${picksStr(longIron.alternativePicks)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userMessage = [
    `Generate the rationale for this player's top-of-bag fitting. Return JSON in the exact structure specified in the system prompt.`,
    '',
    playerBlock,
    '',
    topBlock,
    '',
    secondaryBlock,
    '',
    gappingBlock,
    '',
    longIronBlock,
  ].join('\n');

  return { systemPrompt: SYSTEM_PROMPT, userMessage };
}
