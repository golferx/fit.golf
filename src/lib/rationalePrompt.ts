import type { SwingProfile, Recommendation, GrintSignals } from './types';
import headsDb from './heads.json';

const SYSTEM_PROMPT = `You are an expert golf club fitter writing educational, player-facing recommendations for an online driver fitting tool.

Your job is to write educational, specific rationale that explains the WHY behind every recommendation. Reference actual numbers from the player's data. Be direct and expert — golfers using this tool want to learn, not just get a result.

CRITICAL RULE for every "caution" field: it must describe a DIFFERENT player than this user — never a swing-speed, handicap, spin, or trait range that INCLUDES this player. We recommended this head TO them, so telling them they should avoid it is a contradiction. If you cannot name a genuinely different profile that this head doesn't suit, write a soft fit-note instead (e.g. "Players chasing maximum workability may prefer a lower-spin model"). Never cite a swing-speed threshold at or below this player's speed.

CRITICAL RULE on numbers: never predict gains. Do not state or estimate yards, carry, ball speed, spin or launch the player "will gain" or "could add" with any club. Use only the player's measured numbers and the targets we give you, and describe differences qualitatively (for example "lower-spinning", "launches higher"). If a comparison would need a number we didn't provide, leave the number out.

Return ONLY a valid JSON object with this exact structure (no markdown fences):
{
  "playerSummary": "2-3 sentence plain-English summary of the player's driver profile and the key fitting challenges to solve. Mention specific numbers.",
  "loftRationale": "2-3 sentences explaining WHY this specific loft was calculated — reference attack angle, spin rate, and launch angle interactions. Be specific.",
  "heads": [
    {"rank":1,"whyHead":"2-3 sentences on why this head fits this player — reference CG position, MOI, spin character, draw bias as relevant to their data","keyStrength":"The single most important advantage for this player","caution":"One sentence on a DIFFERENT player profile that would not benefit — must not include this user's swing speed/handicap/traits (see CRITICAL RULE above)"},
    {"rank":2,"whyHead":"...","keyStrength":"...","caution":"..."},
    {"rank":3,"whyHead":"...","keyStrength":"...","caution":"..."}
  ],
  "shafts": [
    {"rank":1,"whyShaft":"2-3 sentences on why this shaft pairs with this player — reference tempo, torque, bend profile, and how it interacts with their measured data","keyStrength":"The single most important advantage","shaftHeadPairing":"Which head from the list above pairs best with this shaft and why"},
    {"rank":2,"whyShaft":"...","keyStrength":"...","shaftHeadPairing":"..."},
    {"rank":3,"whyShaft":"...","keyStrength":"...","shaftHeadPairing":"..."}
  ],
  "educationTips": [
    {"icon":"📐","title":"Loft & Attack Angle","body":"Educational tip specific to this player type about how loft and attack angle interact — 2 sentences"},
    {"icon":"🌀","title":"Spin Optimization","body":"Educational tip about spin management specific to their spin category — 2 sentences"},
    {"icon":"⚖️","title":"Head & Shaft Interaction","body":"Educational tip about how head and shaft spin characters combine and why pairing matters — 2 sentences"}
  ]
}`;

/** Build a human-readable description of the player's current setup if provided */
function describeCurrentSetup(profile: SwingProfile): string {
  const parts: string[] = [];
  if (profile.currentDriverId) {
    const head = headsDb.heads.find((h) => h.id === profile.currentDriverId);
    if (head) {
      parts.push(`${head.brand} ${head.model}`);
    }
  } else if (profile.currentDriver) {
    parts.push(profile.currentDriver);
  }
  if (profile.currentLoftDeg) parts.push(`${profile.currentLoftDeg}° loft`);
  if (profile.currentShaft) parts.push(`with ${profile.currentShaft}`);

  if (parts.length === 0) return 'not provided';
  return parts.join(', ');
}

/** Check if the player's current driver matches one of the recommended heads */
export function isCurrentDriverRecommended(profile: SwingProfile, rec: Recommendation): boolean {
  if (!profile.currentDriverId) return false;
  return rec.topHeads.some((h) => h.id === profile.currentDriverId);
}

/**
 * Everything the golfer gave us, one line each. Numbers and answers are listed
 * together wherever they came from (report, link, CSV or typed in), so the
 * write-up never says a number is missing when the golfer entered it.
 */
export function describeProfile(p: SwingProfile): string {
  // 999 is the report reader's "not on the report".
  const num = (v: number | null | undefined, unit: string) => (v == null || v === 999 ? undefined : `${v}${unit}`);
  const line = (label: string, v: string | undefined) => `- ${label}: ${v || 'not provided'}`;
  const ifGiven = (label: string, v: string | undefined) => (v ? [line(label, v)] : []);

  // Picking an answer ("slightly up") also sets a degree value, so say which it is.
  const attack = p.attackAngleDesc
    ? `${p.attackAngleDesc} (the player's own description, not measured)`
    : num(p.attackAngleDeg, '°');

  return [
    'Numbers:',
    line('Club speed', `${p.clubSpeedMph} mph${p.speedDerived ? ' (estimated, not measured)' : ''}`),
    line('Attack angle', attack),
    line('Launch angle', num(p.launchAngleDeg, '°') ?? p.launchChar),
    line('Backspin', num(p.backspinRpm, ' rpm') ?? p.spinChar),
    ...ifGiven('Ball speed', num(p.ballSpeedMph, ' mph')),
    ...ifGiven('Smash factor', num(p.smashFactor, '')),
    ...ifGiven('Landing angle', num(p.landingAngleDeg, '°')),
    ...ifGiven('Peak height', num(p.apexHeightFt, ' ft')),
    ...ifGiven('Sidespin', p.sidespinRpm ? `${p.sidespinRpm} rpm ${p.sidespinDir ?? ''}`.trim() : undefined),
    ...ifGiven('Club path', num(p.clubPathDeg, '°')),
    ...ifGiven('Face angle', num(p.faceAngleDeg, '°')),
    'Answers:',
    line('Handicap', p.handicap),
    line('Usual miss', p.missTendency),
    line('Tempo', p.tempo),
    line('Goal', p.goal),
  ].join('\n');
}

export function buildRationalePrompt(
  profile: SwingProfile,
  rec: Recommendation,
  grintSignals?: GrintSignals
): { systemPrompt: string; userMessage: string } {
  const currentSetup = describeCurrentSetup(profile);
  const hasCurrent = currentSetup !== 'not provided';
  const currentDriverIsRecommended = isCurrentDriverRecommended(profile, rec);

  const heads = rec.topHeads
    .slice(0, 3)
    .map(
      (h, i) =>
        `${i + 1}. ${h.brand} ${h.model} (family: ${h.family}, spin: ${h.spinChar}, launch: ${h.launchChar}, forgiveness tier: ${h.forgivenessTier}/5, draw built-in: ${h.drawBiasBuiltIn})`
    )
    .join('\n');

  const shafts = rec.topShafts
    .slice(0, 3)
    .map(
      (s, i) =>
        `${i + 1}. ${s.brand} ${s.model} (${[
          `family: ${s.family}`,
          `weight: ${s.weightG}g`,
          s.torque !== undefined && `torque: ${s.torque}°`,
          s.launchChar && `launch: ${s.launchChar}`,
          s.spinChar && `spin: ${s.spinChar}`,
          `tempo: ${s.tempoFit.join('/')}`,
          s.status === 'discontinued' && 'no longer made new',
        ].filter(Boolean).join(', ')})`
    )
    .join('\n');

  const currentBlock = hasCurrent
    ? `\n\nCURRENT SETUP:
- Playing: ${currentSetup}
${
  currentDriverIsRecommended
    ? "- IMPORTANT: The player's current driver is already in the recommended top 3. Your rationale should acknowledge this — they're already in a good setup. For that specific recommendation, frame your 'whyHead' as why their current driver IS still the best fit (validation) and suggest how a shaft or loft adjustment could further refine it. For the other recommendations, frame them as 'alternatives to consider if they're looking to change.'"
    : "- The player's current driver is NOT in the recommended top 3. Your rationale should, where natural, reference their current setup and explain how the recommended heads differ from it (e.g., lower-spinning, higher-launching, more forgiving), tied to their measured data. Do not predict yardage, spin or speed gains."
}`
    : '';

  // Context from a connected account (e.g., The Grint). The handicap is
  // verified when TheGrint marks it valid; fairway%, GIR% and club distances
  // are the golfer's own logged rounds, so the block says so.
  const grintBlock =
    grintSignals?.rationaleSnippet && grintSignals.rationaleSnippet.trim().length > 0
      ? `\n\nCONNECTED-ACCOUNT CONTEXT (TheGrint — the golfer's own logged rounds):
${grintSignals.rationaleSnippet}
- Forgiveness need (derived from on-course stats): ${grintSignals.forgivenessHint}
- Round-to-round consistency: ${grintSignals.consistency}
- Recent handicap trend: ${grintSignals.trend}${
          grintSignals.drivingDifficulty === 'tee-game-weakness'
            ? `
- Driving difficulty: TEE GAME IS THE RELATIVE WEAKNESS — this player scores worse on driving holes (par 4s/5s) than par 3s, or self-reports their big numbers starting off the tee. Emphasise how the recommended head's forgiveness and dispersion control directly addresses where they're losing strokes.`
            : ''
        }
These stats come from rounds the golfer logged in TheGrint; refer to them as their logged stats, not as verified data (e.g., "your logged 36% fairway rate suggests MOI matters here"). They should reinforce, not replace, the launch-monitor analysis.`
      : '';

  // Brand preference block — when the user picks a brand, the engine has
  // already routed the top scored head from that brand to position #1.
  // Tell the model so it can acknowledge the constraint in the rationale
  // and (if the #1 pick wouldn't have been the brand-agnostic best fit)
  // honestly note that positions #2 and #3 are unconstrained.
  const hasBrandPref =
    !!profile.brandPreference &&
    profile.brandPreference !== 'no_preference' &&
    profile.brandPreference !== 'other';
  const top1Brand = rec.topHeads[0]?.brand;
  const brandPrefRespected = hasBrandPref && top1Brand === profile.brandPreference;
  const brandPrefBlock = hasBrandPref
    ? `\n\nBRAND PREFERENCE:
- Player selected ${profile.brandPreference} as their preferred brand.
${
  brandPrefRespected
    ? `- The #1 pick (${top1Brand}) honors that preference. Frame your 'whyHead' for rank 1 as the best ${top1Brand} match for their swing. Positions #2 and #3 are brand-agnostic — surface them as "if you're open to other brands, here's what else fits" so the user understands they're an unconstrained comparison.`
    : `- We could not surface a strong ${profile.brandPreference} option at this player's profile. Your rationale should briefly acknowledge this in the playerSummary (e.g. "we explored ${profile.brandPreference} options but at your profile the better fits came from {brand}"), then proceed with brand-agnostic recommendations.`
}`
    : '';

  // Shaft preference block — only inject when the user opted for
  // aftermarket-only. In that mode the UI hides every stock-shaft surface,
  // so the rationale shouldn't reference stock shafts either.
  const shaftPrefBlock =
    profile.shaftPreference === 'aftermarket'
      ? `\n\nSHAFT PREFERENCE:
- Player explicitly opted for AFTERMARKET shafts only. Do not reference stock shaft options in any rationale; focus the shaft narrative entirely on the aftermarket picks. The player is signaling they want to upgrade beyond what ships with the head.`
      : profile.shaftPreference === 'stock'
      ? `\n\nSHAFT PREFERENCE:
- Player prefers a stock-shaft setup. The rationale can still discuss aftermarket alternatives but should emphasize the no-upcharge stock pairings for each head.`
      : '';

  const userMessage = `PLAYER PROFILE:
${describeProfile(profile)}${currentBlock}${grintBlock}${brandPrefBlock}${shaftPrefBlock}

RECOMMENDED HEADS (ranked by algorithm):
${heads}

RECOMMENDED SHAFTS (ranked by algorithm):
${shafts}

FITTING CONTEXT:
- Optimal loft calculated: ${rec.baseLoft}°
- Draw bias needed: ${rec.needsDraw}
- Spin category vs target band: ${rec.spinCat}
- Matrix key used: ${rec.matrixKey}
- Speed band: ${rec.speedBand}

Write the educational rationale JSON for this player.`;

  return { systemPrompt: SYSTEM_PROMPT, userMessage };
}
