import { buildAffiliateUrl, RETAILERS } from '@/lib/affiliateLinks';
import type { ClubPick } from '@/lib/bagFitter';
import type { BagFitResult } from '@/app/api/bag-fit/route';

/**
 * Build the affiliate-URL map for every unique club pick in the result.
 *
 * Walks all three chunks (top slot primary+alt, every secondary slot, long
 * iron primary+alt) and emits one entry per distinct club.id. Tracking
 * context captures which chunk + rank the click came from so affiliate
 * reports can attribute commissions back to specific recommendations.
 *
 *   clickref taxonomy for bag picks (via buildSubIds in affiliateLinks):
 *     "{productType}_{rankLabel}{rank}_{productId}"
 *   examples:
 *     "fairway-wood_topSlot1_ping-g440-max-fairway"
 *     "hybrid_secondary1Rank2_callaway-quantum-max-hybrid"
 *     "utility-iron_longIronRank1_cobra-king-tec-utility"
 *
 * Note: if a club appears in multiple slots (e.g. same hybrid in two
 * filler positions), the FIRST emit wins. That's intentional — we want
 * one shop link per club id, and the highest-priority placement is the
 * most informative for tracking.
 */
export function buildBagAffiliatesMap(
  result: BagFitResult
): Record<string, { url: string; merchant: string; clickref?: string }> {
  const map: Record<string, { url: string; merchant: string; clickref?: string }> = {};
  const merchant = RETAILERS['2ndswing'].name;

  /** Map a ClubEntry['category'] to ProductInfo['type']. They line up 1:1
   *  but TypeScript needs the narrowing. Returns null for any unknown
   *  category so a future catalog addition doesn't crash the request. */
  function productType(
    category: string
  ): 'fairway-wood' | 'hybrid' | 'utility-iron' | null {
    if (category === 'fairway-wood' || category === 'hybrid' || category === 'utility-iron') {
      return category;
    }
    return null;
  }

  /** Emit one affiliate entry for a pick if we haven't already. */
  function emit(pick: ClubPick, rankLabel: string, rank: number) {
    if (map[pick.club.id]) return;
    const type = productType(pick.club.category);
    if (!type) return;
    const url = buildAffiliateUrl(
      { brand: pick.club.brand, model: pick.club.model, type, id: pick.club.id },
      undefined,
      {
        productType: type,
        productId: pick.club.id,
        rank,
        rankLabel,
      }
    );
    // Cheap presence check — the bag clickref is built inside
    // buildSubIds and isn't trivially recoverable here. Persist it in
    // the URL itself; the affiliates map doesn't need to expose it
    // separately to the client (kept as optional in the shape for
    // future affiliate networks that want it inline).
    if (url) map[pick.club.id] = { url, merchant };
  }

  // Top slot
  result.topSlot.primaryPicks.forEach((p, i) => emit(p, 'topSlot', i + 1));
  result.topSlot.alternativePicks.forEach((p, i) => emit(p, 'topSlotAlt', i + 1));

  // Secondary fillers
  result.secondary.slots.forEach((slot) => {
    slot.picks.forEach((p, i) => emit(p, `secondary${slot.decision.position}Rank`, i + 1));
  });
  // Two-filler trade-off slots (when surfaced)
  result.secondary.expandedOption?.slots.forEach((slot) => {
    slot.picks.forEach((p, i) => emit(p, `secondaryExp${slot.decision.position}Rank`, i + 1));
  });

  // Long-iron slot
  result.longIron.picks.forEach((p, i) => emit(p, 'longIron', i + 1));
  result.longIron.alternativePicks.forEach((p, i) => emit(p, 'longIronAlt', i + 1));

  return map;
}
