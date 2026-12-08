/**
 * Top-slot fitter tests — mini-driver vs fairway-wood decision +
 * club ranking. PLUS secondary-slot tests — gap-sizing,
 * FW-vs-hybrid type selection, and catalog picks.
 *   `npx tsx src/lib/bagFitter.test.ts`
 */
import {
  decideTopSlot,
  fitTopSlot,
  scoreClub,
  decideSecondarySlots,
  fitSecondarySlots,
  decideLongIronSlot,
  fitLongIronSlot,
} from './bagFitter';
import { allClubs } from './clubs';
import type { SwingProfile, ClubEntry } from './types';

let failed = 0;
let passed = 0;
function assert(cond: unknown, label: string, detail?: unknown) {
  if (cond) {
    passed++;
    return;
  }
  failed++;
  console.error(`  ✗ ${label}`);
  if (detail !== undefined) console.error('    ', detail);
}

const base = (over: Partial<SwingProfile>): SwingProfile => ({
  source: 'manual',
  clubSpeedMph: 100,
  dexterity: 'Right Handed',
  handicap: 'mid_8to14',
  needsDrawBias: false,
  spinCategory: 'ok',
  ...over,
});

console.log('\n[top-slot decision: mini vs fairway wood]');
{
  // Tee intent + enough speed → mini-driver primary.
  const d1 = decideTopSlot(base({ topSlotUse: 'tee', clubSpeedMph: 105 }));
  assert(d1.primary === 'mini-driver', `tee + 105mph → mini-driver (got ${d1.primary})`);
  assert(d1.alternative === 'fairway-wood', 'alternative is fairway wood');

  // Tee intent but slower → fairway wood (can't launch a mini).
  const d2 = decideTopSlot(base({ topSlotUse: 'tee', clubSpeedMph: 88 }));
  assert(d2.primary === 'fairway-wood', `tee + 88mph → fairway wood (got ${d2.primary})`);

  // Deck intent → always fairway wood, even at high speed.
  const d3 = decideTopSlot(base({ topSlotUse: 'deck', clubSpeedMph: 110 }));
  assert(d3.primary === 'fairway-wood', `deck intent → fairway wood (got ${d3.primary})`);

  // Both → versatile fairway wood.
  const d4 = decideTopSlot(base({ topSlotUse: 'both', clubSpeedMph: 102 }));
  assert(d4.primary === 'fairway-wood', `both → fairway wood (got ${d4.primary})`);

  // Mini target loft is lower (closer to driver) than the FW target.
  assert(d1.targetLoftPrimary < d1.targetLoftAlt, `mini target loft < FW target (${d1.targetLoftPrimary} < ${d1.targetLoftAlt})`);
}

console.log('\n[loft coverage hard-filter: only clubs that can hit the target]');
{
  const profile = base({ clubSpeedMph: 100 });
  // Qi4D Max: 3W/5W adjustable ±2°, 7W (21°) and 9W (24°) fixed.
  const mixed = allClubs().find((c) => c.id === 'tm-qi4d-max-fairway') as ClubEntry;
  // 22.5° is out of reach: the 5-wood tops out at 20°, the fixed 7-wood can't bend.
  assert(scoreClub(mixed, profile, 22.5) <= -999, 'head excluded for a loft it cannot hit (22.5°)');
  assert(scoreClub(mixed, profile, 21) > -999, 'head scored for a loft it CAN hit (fixed 21° 7-wood)');
}

console.log('\n[fitTopSlot: brand-diverse, sub-type-correct picks]');
{
  // Fast tee player → mini-driver primary picks should all be mini-drivers.
  const fit = fitTopSlot(base({ topSlotUse: 'tee', clubSpeedMph: 108 }));
  assert(fit.decision.primary === 'mini-driver', 'primary is mini-driver');
  assert(fit.primaryPicks.length > 0, 'returned at least one mini-driver pick');
  assert(
    fit.primaryPicks.every((p) => p.club.subType === 'mini-driver'),
    'all primary picks are mini-drivers'
  );
  assert(
    fit.alternativePicks.every((p) => p.club.subType !== 'mini-driver'),
    'alternative picks are fairway woods'
  );

  // Mid-handicap, mid-speed, deck use → forgiving fairway woods, distinct brands.
  const fit2 = fitTopSlot(base({ topSlotUse: 'deck', clubSpeedMph: 92, handicap: 'highMid_15to20' }));
  assert(fit2.primaryPicks.length >= 2, 'multiple FW picks for a deck player');
  const brands = fit2.primaryPicks.map((p) => p.club.brand);
  assert(new Set(brands).size === brands.length, `FW picks are brand-diverse (got ${brands.join(', ')})`);
  // A high-handicapper shouldn't get a low-forgiveness players' wood at #1.
  assert(fit2.primaryPicks[0].club.forgivenessTier >= 3, `#1 FW is forgiving for a 15-20 hcp (tier ${fit2.primaryPicks[0].club.forgivenessTier})`);
}

console.log('\n[each pick carries a usable loft setting]');
{
  const fit = fitTopSlot(base({ topSlotUse: 'both', clubSpeedMph: 98 }));
  for (const p of fit.primaryPicks) {
    assert(p.club.lofts.includes(p.stampedLoft), `${p.club.id} pick uses a real stamped loft (${p.stampedLoft})`);
    assert(Math.abs(p.adjustment) <= (p.club.adjustRangeDeg ?? 0) + 0.75, `${p.club.id} adjustment within hosel range`);
  }
}

// ─── secondary slot decisions ───────────────────────────────────────

console.log('\n[secondary slot sizing — 14-club budget caps fillers at 1]');
{
  // 14-club budget: driver + putter + 4 wedges + 4-9 irons = 12 fixed.
  // That leaves 2 top-of-bag spots — top slot + at most ONE filler.
  // Verify ANY profile with a real gap-span gets exactly 1 filler (never 2).
  const profiles: Partial<SwingProfile>[] = [
    { clubSpeedMph: 82, handicap: 'highMid_15to20', topSlotUse: 'deck' },
    { clubSpeedMph: 100, handicap: 'mid_8to14', topSlotUse: 'both' },
    { clubSpeedMph: 108, handicap: 'low_1to7', topSlotUse: 'tee' },
    { clubSpeedMph: 115, handicap: 'scratch_plus', topSlotUse: 'both' },
  ];
  for (const ps of profiles) {
    const p = base(ps);
    const top = fitTopSlot(p);
    const sec = fitSecondarySlots(p, top);
    assert(
      sec.numSlots <= 1,
      `14-club budget: ${ps.clubSpeedMph}mph cap at 1 filler (got ${sec.numSlots})`
    );
    assert(
      sec.slots.length <= 1,
      `${ps.clubSpeedMph}mph slots.length cap at 1 (got ${sec.slots.length})`
    );
  }
}

console.log('\n[secondary slot type — slow speed favours hybrid]');
{
  // Slow swing (<90) → every filler should be a hybrid (rule 3).
  const slow = base({ clubSpeedMph: 85, handicap: 'high_21plus', topSlotUse: 'both' });
  const top = fitTopSlot(slow);
  const sec = fitSecondarySlots(slow, top);
  assert(
    sec.slots.every((s) => s.decision.type === 'hybrid'),
    `all fillers are hybrids at 85mph (got ${sec.slots.map((s) => s.decision.type).join(', ')})`
  );
}

console.log('\n[secondary slot type — mini-driver up top → first filler is FW]');
{
  // Player carrying a mini-driver up top needs a deck-usable wood next.
  const tee = base({ clubSpeedMph: 108, handicap: 'low_1to7', topSlotUse: 'tee' });
  const top = fitTopSlot(tee);
  assert(top.decision.primary === 'mini-driver', 'precondition: top slot is mini');
  const sec = fitSecondarySlots(tee, top);
  if (sec.slots.length > 0) {
    assert(
      sec.slots[0].decision.type === 'fairway-wood',
      `first filler after a mini is a FW (got ${sec.slots[0].decision.type})`
    );
  }
}

console.log('\n[secondary slot gap math — single filler bounded by top + irons]');
{
  // With the 14-club cap there's at most one filler. Verify that single
  // filler sits between the top slot and the longest iron in both loft
  // and (engine-internal) carry.
  const p = base({ clubSpeedMph: 100, handicap: 'mid_8to14', topSlotUse: 'both' });
  const top = fitTopSlot(p);
  const topLoft =
    (top.primaryPicks[0]?.stampedLoft ?? top.decision.targetLoftPrimary) +
    (top.primaryPicks[0]?.adjustment ?? 0);
  const result = fitSecondarySlots(p, top);
  if (result.slots.length > 0) {
    const s = result.slots[0].decision;
    assert(
      s.targetCarry < result.topSlotCarry,
      'filler carries shorter than the top slot'
    );
    assert(
      s.targetCarry > result.longestIron.carry,
      `filler carries further than the ${result.longestIron.label}`
    );
    assert(s.targetLoft > topLoft, 'filler loft > top slot loft');
  }
}

console.log('\n[secondary picks are real, fittable catalog clubs]');
{
  const p = base({ clubSpeedMph: 100, handicap: 'mid_8to14', topSlotUse: 'both' });
  const sec = fitSecondarySlots(p, fitTopSlot(p));
  for (const s of sec.slots) {
    assert(s.picks.length > 0, `slot ${s.decision.position} has at least one pick`);
    for (const pick of s.picks) {
      const expectedCat = s.decision.type === 'fairway-wood' ? 'fairway-wood' : 'hybrid';
      assert(
        pick.club.category === expectedCat,
        `pick category matches decision type (${pick.club.category} vs ${expectedCat})`
      );
      assert(
        pick.club.lofts.includes(pick.stampedLoft),
        `${pick.club.id} pick uses a real stamped loft (${pick.stampedLoft})`
      );
      assert(
        Math.abs(pick.adjustment) <= (pick.club.adjustRangeDeg ?? 0) + 0.75,
        `${pick.club.id} adjustment within hosel range`
      );
    }
  }
}

console.log('\n[scratch player with adequate speed → may need 0 fillers]');
{
  // decideSecondarySlots is the surface for the 0-filler edge case — when the
  // longest iron is a 4i and the player has the speed to keep the gap tight,
  // a 2nd wood/hybrid isn't required.
  const scratch = base({ clubSpeedMph: 120, handicap: 'scratch_plus', topSlotUse: 'tee' });
  // Manufacture a tiny span (top-slot carry just above longest iron) so we
  // exercise the 0-filler branch deterministically.
  const tinyResult = decideSecondarySlots(scratch, 215, 'mini-driver');
  assert(
    tinyResult.numSlots === 0,
    `tiny span → 0 fillers (got ${tinyResult.numSlots}, span=${tinyResult.carrySpan})`
  );
}

// ─── long-iron slot ("4-iron spot") decision + picks ───────────────

console.log('\n[long-iron type decision — speed gate]');
{
  // <85 mph → high-loft-wood primary when slot loft is wood-viable (≤25°).
  // mid_8to14 → 5-iron slot at 24° → 9-wood (viable).
  const slow = decideLongIronSlot(base({ clubSpeedMph: 82, handicap: 'mid_8to14' }));
  assert(slow.type === 'high-loft-wood', `82mph mid → high-loft-wood (got ${slow.type})`);
  assert(slow.alternativeType === 'hybrid', `alt is hybrid (got ${slow.alternativeType})`);
  assert(slow.woodName === '9-wood', `woodName populated correctly (got ${slow.woodName})`);

  // <85 mph + highMid → 6-iron slot at 27° → wood NOT viable (would be
  // an 11-wood, unrealistic). Should route to hybrid instead, no wood alt.
  const slowHighMid = decideLongIronSlot(base({ clubSpeedMph: 82, handicap: 'highMid_15to20' }));
  assert(
    slowHighMid.type === 'hybrid',
    `82mph highMid (27° slot) → hybrid (wood-gated, got ${slowHighMid.type})`
  );

  // scratch_plus → 4-iron at 22° → 7-wood (viable).
  const slowScratch = decideLongIronSlot(base({ clubSpeedMph: 80, handicap: 'scratch_plus' }));
  assert(
    slowScratch.type === 'high-loft-wood',
    `even scratch at 80mph → high-loft-wood (got ${slowScratch.type})`
  );
  assert(slowScratch.woodName === '7-wood', `4-iron slot wood = 7-wood (got ${slowScratch.woodName})`);
}

console.log('\n[long-iron type decision — handicap drives launchable options]');
{
  const high = decideLongIronSlot(base({ clubSpeedMph: 92, handicap: 'high_21plus' }));
  assert(high.type === 'hybrid', `high hcp → hybrid (got ${high.type})`);

  const mid = decideLongIronSlot(base({ clubSpeedMph: 100, handicap: 'mid_8to14' }));
  assert(mid.type === 'hybrid', `mid hcp → hybrid (got ${mid.type})`);
  assert(mid.alternativeType === 'utility-iron', `mid alt is utility iron (got ${mid.alternativeType})`);

  const low = decideLongIronSlot(base({ clubSpeedMph: 105, handicap: 'low_1to7' }));
  assert(low.type === 'utility-iron', `low hcp → utility iron (got ${low.type})`);

  const scratchFast = decideLongIronSlot(base({ clubSpeedMph: 115, handicap: 'scratch_plus' }));
  assert(
    scratchFast.type === 'long-iron',
    `scratch + 115 → long iron viable (got ${scratchFast.type})`
  );
}

console.log('\n[long-iron type decision — low-spin profile escalates]');
{
  // Mid-handicap normally → hybrid (alt: utility iron). Low-spin profile
  // should swap the alt to high-loft-wood (more launch help).
  const lowSpinMid = decideLongIronSlot(
    base({ clubSpeedMph: 100, handicap: 'mid_8to14', spinCategory: 'low' })
  );
  assert(lowSpinMid.type === 'hybrid', 'low-spin mid still hybrid primary');
  assert(
    lowSpinMid.alternativeType === 'high-loft-wood',
    `low-spin mid alt becomes high-loft-wood (got ${lowSpinMid.alternativeType})`
  );
}

console.log('\n[long-iron slot target loft tracks the iron set start]');
{
  // The loft should match LONGEST_IRON_BY_HCP via the handicap, not vary by
  // speed (since speed only changes the TYPE, not the slot loft).
  const slow = decideLongIronSlot(base({ clubSpeedMph: 82, handicap: 'high_21plus' }));
  const fast = decideLongIronSlot(base({ clubSpeedMph: 110, handicap: 'high_21plus' }));
  assert(
    slow.targetLoft === fast.targetLoft,
    `same hcp → same target loft regardless of speed (${slow.targetLoft} vs ${fast.targetLoft})`
  );
  assert(slow.ironLabel === '7-iron', `high_21plus → 7-iron slot (got ${slow.ironLabel})`);
}

console.log('\n[long-iron picks are real catalog clubs in the chosen pool]');
{
  // Mid + 100mph → hybrid type. Picks must be hybrids that cover 24°.
  const fit = fitLongIronSlot(base({ clubSpeedMph: 100, handicap: 'mid_8to14' }));
  assert(fit.decision.type === 'hybrid', 'precondition: mid → hybrid');
  assert(fit.picks.length > 0, 'mid 100mph hybrid pool has picks at 24°');
  for (const p of fit.picks) {
    assert(p.club.category === 'hybrid', `pick is hybrid (${p.club.category})`);
    assert(
      p.club.lofts.includes(p.stampedLoft),
      `pick uses a real stamped loft (${p.stampedLoft})`
    );
  }
  // Low + 108 → utility-iron type. Picks must be utility irons covering 22°.
  const lowFit = fitLongIronSlot(base({ clubSpeedMph: 108, handicap: 'low_1to7' }));
  assert(lowFit.decision.type === 'utility-iron', 'precondition: low → utility iron');
  for (const p of lowFit.picks) {
    assert(
      p.club.category === 'utility-iron',
      `utility pick is utility-iron (${p.club.category})`
    );
  }
}

console.log('\n[long-iron picks empty when type is long-iron — note rendered instead]');
{
  // Scratch + 115mph → long-iron primary; we don't catalog iron sets.
  const fit = fitLongIronSlot(base({ clubSpeedMph: 115, handicap: 'scratch_plus' }));
  assert(fit.decision.type === 'long-iron', 'precondition: scratch+ fast → long iron');
  assert(fit.picks.length === 0, 'long-iron type has no catalog picks');
  assert(
    fit.decision.longIronNote.length > 0,
    'longIronNote is populated so the UI has something to render'
  );
  // The alternative (utility iron) should still produce concrete picks for
  // the player to consider.
  assert(
    fit.alternativePicks.length > 0,
    `alternative picks (utility iron) populated (${fit.alternativePicks.length})`
  );
}

console.log('\n[top-slot fairway loft — discrete 3W vs 4W buckets by speed × use]');
{
  // ≥110 mph (any use) → 3-wood (15°) regardless of use intent.
  const fast = decideTopSlot(base({ clubSpeedMph: 115, topSlotUse: 'deck' }));
  assert(fast.targetLoftPrimary === 15, `115mph deck → 15° (got ${fast.targetLoftPrimary})`);
  assert(fast.fwClass === '3-wood', `115mph deck → 3-wood class (got ${fast.fwClass})`);

  const fastBoth = decideTopSlot(base({ clubSpeedMph: 110, topSlotUse: 'both' }));
  assert(fastBoth.targetLoftPrimary === 15, `110mph both → 15° (got ${fastBoth.targetLoftPrimary})`);

  // 100-109 mph + 'both' → 3-wood (15°). The tee usage carries the 3-wood.
  const midBoth = decideTopSlot(base({ clubSpeedMph: 100, topSlotUse: 'both' }));
  assert(midBoth.targetLoftPrimary === 15, `100mph both → 15° (got ${midBoth.targetLoftPrimary})`);
  assert(midBoth.fwClass === '3-wood', `100mph both → 3-wood class (got ${midBoth.fwClass})`);

  const midBothEdge = decideTopSlot(base({ clubSpeedMph: 105, topSlotUse: 'both' }));
  assert(midBothEdge.targetLoftPrimary === 15, `105mph both → 15° (got ${midBothEdge.targetLoftPrimary})`);

  // 100-109 mph + 'deck' → 4-wood (17°). Pure deck use at sub-110 needs the loft.
  const midDeck = decideTopSlot(base({ clubSpeedMph: 105, topSlotUse: 'deck' }));
  assert(midDeck.targetLoftPrimary === 17, `105mph deck → 17° (got ${midDeck.targetLoftPrimary})`);
  assert(midDeck.fwClass === '4-wood', `105mph deck → 4-wood class (got ${midDeck.fwClass})`);

  // <100 mph (any use) → 4-wood (17°). Launch dominates below this threshold.
  const slowBoth = decideTopSlot(base({ clubSpeedMph: 95, topSlotUse: 'both' }));
  assert(slowBoth.targetLoftPrimary === 17, `95mph both → 17° (got ${slowBoth.targetLoftPrimary})`);
  assert(slowBoth.fwClass === '4-wood', `95mph both → 4-wood class (got ${slowBoth.fwClass})`);

  const slowDeck = decideTopSlot(base({ clubSpeedMph: 82, topSlotUse: 'deck' }));
  assert(slowDeck.targetLoftPrimary === 17, `82mph deck → 17° (got ${slowDeck.targetLoftPrimary})`);
}

console.log('\n[top-slot picks land on real catalog stamped lofts (no synthetic 14°)]');
{
  // Whatever the player profile, the recommended pick should use a stamped
  // loft that actually exists in the catalog. This was the old bug — the gap
  // math computed 14° for a 100mph mid player, but no real wood ships in 14°.
  const profiles = [
    { speed: 82, use: 'deck' as const },
    { speed: 95, use: 'both' as const },
    { speed: 100, use: 'both' as const },
    { speed: 105, use: 'deck' as const },
    { speed: 115, use: 'both' as const },
  ];
  for (const ps of profiles) {
    const fit = fitTopSlot(base({ clubSpeedMph: ps.speed, topSlotUse: ps.use }));
    for (const p of fit.primaryPicks) {
      assert(
        p.club.lofts.includes(p.stampedLoft),
        `${ps.speed}mph ${ps.use}: ${p.club.id} pick uses a real stamped loft (got ${p.stampedLoft})`
      );
    }
  }
}

console.log('\n[long-iron preference override — forgiveness-first upgrades to hybrid]');
{
  // Low handicap baseline → utility iron. Forgiveness-first should swap to hybrid.
  const low = decideLongIronSlot(
    base({ clubSpeedMph: 105, handicap: 'low_1to7', longIronPreference: 'forgiveness-first' })
  );
  assert(low.type === 'hybrid', `low+forgiveness-first → hybrid (got ${low.type})`);
  assert(
    low.alternativeType === 'utility-iron',
    `original primary kept as alt (got ${low.alternativeType})`
  );

  // Scratch + fast baseline → long-iron. Forgiveness-first → hybrid, long-iron as alt.
  const scratch = decideLongIronSlot(
    base({ clubSpeedMph: 115, handicap: 'scratch_plus', longIronPreference: 'forgiveness-first' })
  );
  assert(
    scratch.type === 'hybrid',
    `scratch+fast+forgiveness-first → hybrid (got ${scratch.type})`
  );

  // Forgiveness-first when baseline is already hybrid → no-op.
  const midNoOp = decideLongIronSlot(
    base({ clubSpeedMph: 100, handicap: 'mid_8to14', longIronPreference: 'forgiveness-first' })
  );
  assert(midNoOp.type === 'hybrid', 'mid baseline hybrid stays hybrid (no double-swap)');
}

console.log('\n[long-iron preference override — control-first upgrades to utility iron]');
{
  // High-handicap baseline → hybrid. Control-first should swap to utility iron.
  const high = decideLongIronSlot(
    base({ clubSpeedMph: 95, handicap: 'high_21plus', longIronPreference: 'control-first' })
  );
  assert(
    high.type === 'utility-iron',
    `high+control-first → utility iron (got ${high.type})`
  );

  // Control-first when baseline is already utility-iron → no-op.
  const lowNoOp = decideLongIronSlot(
    base({ clubSpeedMph: 105, handicap: 'low_1to7', longIronPreference: 'control-first' })
  );
  assert(lowNoOp.type === 'utility-iron', 'low baseline utility iron stays utility iron');
}

console.log('\n[long-iron preference — control-first ignored under launch gate (<85 mph)]');
{
  // Speed under 85 → baseline is high-loft-wood. Control-first should be
  // SUPPRESSED (launch gate); type stays as the forgiving choice.
  const slow = decideLongIronSlot(
    base({ clubSpeedMph: 80, handicap: 'mid_8to14', longIronPreference: 'control-first' })
  );
  assert(
    slow.type === 'high-loft-wood',
    `80mph+control-first stays high-loft-wood (launch gate, got ${slow.type})`
  );
  assert(
    slow.reason.includes('control-first'),
    'reason mentions the gating so the user understands why we overrode them'
  );
}

console.log('\n[top-slot cascade: tee intent forces first filler to be FW]');
{
  // Slower player who said TEE-only for the top slot. Top slot will resolve
  // to a fairway wood (can't launch a mini). First secondary filler must
  // ALSO be a fairway wood (deck-friendly companion) — not a hybrid as the
  // generic speed/handicap rules would have picked at this speed.
  const slowTee = base({
    clubSpeedMph: 87,
    handicap: 'mid_8to14',
    topSlotUse: 'tee',
  });
  const top = fitTopSlot(slowTee);
  const sec = fitSecondarySlots(slowTee, top);
  if (sec.slots.length > 0) {
    assert(
      sec.slots[0].decision.type === 'fairway-wood',
      `tee-only top slot + slower player → first filler is FW (got ${sec.slots[0].decision.type})`
    );
  }

  // Sanity: 'both' intent at the same speed → reverts to whatever the rules
  // would have picked (often a hybrid in this profile).
  const bothIntent = { ...slowTee, topSlotUse: 'both' as const };
  const top2 = fitTopSlot(bothIntent);
  const sec2 = fitSecondarySlots(bothIntent, top2);
  if (sec2.slots.length > 0) {
    // We don't lock the type here — just confirm the override is gone.
    assert(
      sec2.slots[0].decision.reason !== sec.slots[0].decision.reason,
      'with topSlotUse=both the cascade reason is different (override not applied)'
    );
  }
}

console.log('\n[fallback: empty primary picks promote alternative to primary]');
{
  // Senior 82mph hcp highMid → high-loft-wood primary. The 27° target sits
  // right at the upper edge of our wood catalog; the swap-if-empty fallback
  // should still produce a populated primary picks[].
  const fit = fitLongIronSlot(base({ clubSpeedMph: 82, handicap: 'highMid_15to20' }));
  assert(
    fit.picks.length > 0,
    `senior 82mph long-iron slot has populated picks after fallback (got ${fit.picks.length})`
  );
  // The decision.type should be EITHER the original high-loft-wood (if
  // catalog covers it — e.g. G440 Max FW @ 26°+1) OR swapped to hybrid.
  assert(
    fit.decision.type === 'high-loft-wood' || fit.decision.type === 'hybrid',
    `decision type is wood or its fallback hybrid (got ${fit.decision.type})`
  );
}

console.log('\n[known carries: reported longest iron beats the handicap table]');
{
  // A 21+ handicap is assumed to top out at a 7-iron — but if they SAY they
  // carry a 5-iron, the gap chain bottoms out at the 5-iron.
  const assumed = decideLongIronSlot(base({ handicap: 'high_21plus' }));
  assert(assumed.ironLabel === '7-iron', `21+ assumption is 7-iron (got ${assumed.ironLabel})`);
  const reported = decideLongIronSlot(
    base({ handicap: 'high_21plus', knownCarries: { longestIron: '5-iron' } })
  );
  assert(reported.ironLabel === '5-iron', `reported 5-iron wins (got ${reported.ironLabel})`);
  assert(
    reported.targetLoft < assumed.targetLoft,
    `5-iron slot loft is stronger than 7-iron (got ${reported.targetLoft} vs ${assumed.targetLoft})`
  );
}

console.log('\n[known carries: reported carries anchor the secondary span]');
{
  // Same player, but reported anchors stretch the span (long driver carry,
  // honest short iron carry) → the engine must still produce sane output,
  // and the longest-iron carry must echo the reported value exactly.
  const noData = decideSecondarySlots(base({}), 220, 'fairway-wood');
  const anchored = decideSecondarySlots(
    base({ knownCarries: { driverCarryYds: 250, longestIronCarryYds: 170 } }),
    220,
    'fairway-wood'
  );
  assert(
    anchored.longestIron.carry === 170,
    `reported longest-iron carry is used verbatim (got ${anchored.longestIron.carry})`
  );
  assert(
    noData.longestIron.carry !== 170 || anchored.carrySpan !== noData.carrySpan,
    'anchored span differs from the pure-model span'
  );
  // Filler target carries stay inside the span.
  for (const d of anchored.decisions) {
    assert(
      d.targetCarry < 220 && d.targetCarry > 170,
      `filler target carry inside the span (got ${d.targetCarry})`
    );
  }
}

console.log('\n[known carries: the top-slot carry belongs to the club it was reported for]');
{
  // The same club: the player's number is the slot's carry, verbatim.
  const same = base({
    topSlotUse: 'both',
    knownCarries: { topSlotCarryYds: 226 },
    currentTopOfBag: { belowDriver: { type: '3-wood', loftDeg: 15 } },
  });
  const sameTop = fitTopSlot(same);
  const sameLoft = sameTop.primaryPicks[0].stampedLoft + sameTop.primaryPicks[0].adjustment;
  const sameSec = fitSecondarySlots(same, sameTop);
  assert(sameLoft === 15, `100 mph, tee + deck: a 15° 3-wood is recommended (got ${sameLoft}°)`);
  assert(sameSec.topSlotCarry === 226 && sameSec.topSlotCarryFrom?.kind === 'reported', `same club: reported carry used verbatim (got ${sameSec.topSlotCarry})`);

  // The reported bug: a 4-wood recommended, the player's 3-wood 15° at 228 and
  // 4-iron at 190. The 4-wood must not take the 3-wood's carry, and the
  // filler must have more loft than the 4-wood above it.
  const p = base({
    clubSpeedMph: 104,
    topSlotUse: 'deck',
    knownCarries: { topSlotCarryYds: 228, longestIron: '4-iron', longestIronCarryYds: 190 },
    currentTopOfBag: { belowDriver: { type: '3-wood', loftDeg: 15 } },
  });
  const top = fitTopSlot(p);
  const topLoft = top.primaryPicks[0].stampedLoft + top.primaryPicks[0].adjustment;
  const sec = fitSecondarySlots(p, top);
  assert(topLoft > 15, `a higher-lofted wood is recommended (got ${topLoft}°)`);
  assert(sec.topSlotCarry < 228 && sec.topSlotCarry > 190, `the 4-wood's carry is converted, below the 3-wood's 228 (got ${sec.topSlotCarry})`);
  assert(sec.topSlotCarryFrom?.kind === 'converted', 'and says it was converted from the 3-wood');
  const filler = sec.slots[0]?.decision;
  assert(filler && filler.targetLoft > topLoft && filler.targetLoft < 22, `filler loft sits between the 4-wood and the 4-iron (got ${filler?.targetLoft}°)`);
  assert(filler && filler.targetCarry < sec.topSlotCarry && filler.targetCarry > 190, `filler carry sits between them (got ${filler?.targetCarry})`);

  // Type only, no loft: the type's usual loft places the carry.
  const typeOnly = base({ clubSpeedMph: 104, topSlotUse: 'deck', knownCarries: { topSlotCarryYds: 228 }, currentTopOfBag: { belowDriver: { type: '3-wood' } } });
  assert(fitSecondarySlots(typeOnly, fitTopSlot(typeOnly)).topSlotCarryFrom?.kind === 'converted', 'type without loft: converted from the 3-wood\'s usual 15°');

  // No type, no loft: the carry can't be placed, so the model carries the slot.
  const bare = base({ topSlotUse: 'both', knownCarries: { topSlotCarryYds: 240 } });
  const bareSec = fitSecondarySlots(bare, fitTopSlot(bare));
  assert(bareSec.topSlotCarry !== 240 && bareSec.topSlotCarryFrom?.kind === 'estimated', `an unplaced carry isn't used as the slot's carry (got ${bareSec.topSlotCarry})`);
}

console.log('\n[known carries: lofts step up down the bag]');
{
  let checked = 0, bad = 0;
  for (const clubSpeedMph of [85, 95, 104, 112]) {
    for (const topSlotUse of ['tee', 'deck', 'both'] as const) {
      for (const [type, loftDeg] of [['3-wood', 15], ['5-wood', 18], ['Mini-driver', 12]] as const) {
        for (const delta of [-15, 0, 15]) {
          const prof = base({ clubSpeedMph, topSlotUse, currentTopOfBag: { belowDriver: { type, loftDeg } } });
          const model = fitSecondarySlots(prof, fitTopSlot(prof)).topSlotCarry;
          const p = { ...prof, knownCarries: { topSlotCarryYds: model + delta } };
          const top = fitTopSlot(p);
          const t = top.primaryPicks[0];
          const topLoft = t ? t.stampedLoft + t.adjustment : top.decision.targetLoftPrimary;
          const sec = fitSecondarySlots(p, top);
          let prev = topLoft;
          for (const s of [...sec.slots, ...(sec.expandedOption?.slots ?? [])].map((x) => x.decision)) {
            checked++;
            if (s.targetLoft <= prev && s.position !== 1) bad++;
            if (s.position === 1 && s.targetLoft <= topLoft) bad++;
            prev = s.targetLoft;
          }
        }
      }
    }
  }
  assert(checked > 0 && bad === 0, `every filler has more loft than the club above it (${bad} of ${checked} did not)`);
}

console.log('\n[no reported carries: unchanged]');
{
  const p = base({ clubSpeedMph: 104, topSlotUse: 'deck' });
  const sec = fitSecondarySlots(p, fitTopSlot(p));
  assert(sec.topSlotCarry === 213 && sec.slots[0]?.decision.targetLoft === 21 && sec.longestIron.carry === 164, `104 mph, deck, no carries: 213 / 21° / 164 as before (got ${sec.topSlotCarry} / ${sec.slots[0]?.decision.targetLoft}° / ${sec.longestIron.carry})`);
}

console.log('\n[known carries: launch gates still use REAL speed, not gap speed]');
{
  // 80 mph player reporting a tour-length 280y driver carry: the gap math
  // scales up, but the mini-driver gate (95 mph) must still block a mini.
  const d = decideTopSlot(
    base({
      clubSpeedMph: 80,
      topSlotUse: 'tee',
      knownCarries: { driverCarryYds: 280 },
    })
  );
  assert(
    d.primary === 'fairway-wood',
    `80mph stays gated out of a mini-driver despite a long reported carry (got ${d.primary})`
  );
}

console.log('\n[two-filler trade-off: surfaced only when one filler leaves a wide gap]');
{
  // Wide span (57y): one filler → 28.5y gaps, well past mid-bag tolerance →
  // the expanded layout must be computed.
  const wide = decideSecondarySlots(
    base({ knownCarries: { longestIronCarryYds: 155 } }),
    212,
    'fairway-wood'
  );
  assert(
    wide.expandedDecisions !== undefined && wide.expandedDecisions.length === 2,
    `57y span surfaces a 2-filler option (got ${wide.expandedDecisions?.length})`
  );
  // Expanded targets descend and sit inside the span.
  if (wide.expandedDecisions) {
    const [a, b] = wide.expandedDecisions;
    assert(a.targetCarry > b.targetCarry, 'expanded fillers descend in carry');
    assert(
      a.targetCarry < 212 && b.targetCarry > 155,
      `expanded targets inside the span (got ${a.targetCarry}, ${b.targetCarry})`
    );
    // Rule 3: the last of two fillers flows into the irons as a hybrid.
    assert(b.type === 'hybrid', `last expanded filler is a hybrid (got ${b.type})`);
  }

  // Healthy span (30y): one filler → 15y gaps, inside tolerance → no option.
  const healthy = decideSecondarySlots(
    base({ knownCarries: { longestIronCarryYds: 182 } }),
    212,
    'fairway-wood'
  );
  assert(
    healthy.expandedDecisions === undefined,
    `30y span does NOT surface a 2-filler option`
  );

  // No-filler span (≤17y): nothing to expand.
  const tiny = decideSecondarySlots(
    base({ knownCarries: { longestIronCarryYds: 200 } }),
    212,
    'fairway-wood'
  );
  assert(tiny.numSlots === 0 && tiny.expandedDecisions === undefined, 'no-filler span stays bare');
}

console.log('\n[two-filler trade-off: fitSecondarySlots populates picks + gap numbers]');
{
  const profile = base({
    topSlotUse: 'both',
    knownCarries: { topSlotCarryYds: 212, longestIronCarryYds: 155 },
  });
  const top = fitTopSlot(profile);
  const sec = fitSecondarySlots(profile, top);
  assert(sec.expandedOption !== undefined, 'expanded option present on the fit result');
  if (sec.expandedOption) {
    assert(
      sec.expandedOption.slots.every((s) => s.picks.length > 0),
      'every expanded slot has catalog picks'
    );
    assert(
      sec.expandedOption.maxGapExpanded < sec.expandedOption.maxGapStandard,
      `expanded layout tightens the max gap (${sec.expandedOption.maxGapExpanded} < ${sec.expandedOption.maxGapStandard})`
    );
    assert(
      sec.expandedOption.tradeoff.includes('wedge'),
      'trade-off copy names the wedge cost'
    );
  }
}

console.log('\n[AoA-adjusted launchability gates (driver-flow methodology)]');
{
  // Steep-down delivery compresses woods off the deck: a 106mph deck player
  // who hits down 3° clears the (shifted) 3-wood gate that a sweeping
  // upward player at the same speed does not.
  const steepDown = decideTopSlot(
    base({ topSlotUse: 'deck', clubSpeedMph: 106, attackAngleDesc: 'Slightly down (−1° to −3°)' })
  );
  const sweeper = decideTopSlot(
    base({ topSlotUse: 'deck', clubSpeedMph: 106, attackAngleDesc: 'Slightly up (+1° to +3°)' })
  );
  assert(steepDown.fwClass === '3-wood', `−2° at 106mph deck → 3-wood (got ${steepDown.fwClass})`);
  assert(sweeper.fwClass === '4-wood', `+2° at 106mph deck → 4-wood (got ${sweeper.fwClass})`);
  assert(steepDown.aoa?.source === 'described', 'decision carries the AoA source');

  // Mini gate shifts the OPPOSITE way: hitting up makes the mini launch
  // off a tee, so an upward 93mph tee player gets the mini while a steep-
  // down 93mph player does not.
  const upTee = decideTopSlot(
    base({ topSlotUse: 'tee', clubSpeedMph: 93, attackAngleDesc: 'Slightly up (+1° to +3°)' })
  );
  const downTee = decideTopSlot(
    base({ topSlotUse: 'tee', clubSpeedMph: 93, attackAngleDesc: 'Slightly down (−1° to −3°)' })
  );
  assert(upTee.primary === 'mini-driver', `+2° at 93mph tee → mini (got ${upTee.primary})`);
  assert(downTee.primary === 'fairway-wood', `−2° at 93mph tee → fairway wood (got ${downTee.primary})`);

  // No AoA data → assumed prior, surfaced as such.
  const assumed = decideTopSlot(base({ topSlotUse: 'both', clubSpeedMph: 96 }));
  assert(assumed.aoa?.source === 'assumed', 'absent AoA fits on the assumed prior');
}

console.log('\n[near-boundary candor on the 3-wood/4-wood line]');
{
  // The assumed prior at 99mph/'both' puts the gate at ~96mph — this player
  // sits ~3mph over it: close call, the note must say either club works.
  const near = decideTopSlot(base({ topSlotUse: 'both', clubSpeedMph: 98 }));
  assert(
    near.gappingNote.includes('either works'),
    `near-gate decision carries the either-works note (margin case, got: ${near.gappingNote.slice(-80)})`
  );
  // Far from the gate → no hedging.
  const far = decideTopSlot(base({ topSlotUse: 'both', clubSpeedMph: 118 }));
  assert(!far.gappingNote.includes('either works'), 'clear-margin decision does not hedge');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
