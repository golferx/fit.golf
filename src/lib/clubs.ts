import clubsJson from './clubs.json';
import type { ClubCatalog, ClubEntry } from './types';

const catalog = clubsJson as unknown as ClubCatalog;

export function allClubs(): ClubEntry[] {
  return [...catalog.fairwayWoods, ...catalog.hybrids, ...catalog.utilityIrons];
}

export function clubsByCategory(category: ClubEntry['category']): ClubEntry[] {
  return allClubs().filter((c) => c.category === category);
}

/**
 * The loft window each stamped loft can present:
 *   - bonded/fixed head, or a loft listed in fixedLofts → [loft, loft]
 *   - adjustable head → [loft − down, loft + up], from adjustRange when the
 *     hosel moves further one way (Titleist SureFit), else ± adjustRangeDeg
 */
export function loftWindows(
  club: ClubEntry
): Array<{ stamped: number; min: number; max: number }> {
  return club.lofts.map((loft) => {
    const fixed = !club.adjustable || (club.fixedLofts ?? []).includes(loft);
    const up = fixed ? 0 : club.adjustRange?.up ?? club.adjustRangeDeg ?? 0;
    const down = fixed ? 0 : club.adjustRange?.down ?? club.adjustRangeDeg ?? 0;
    return { stamped: loft, min: loft - down, max: loft + up };
  });
}

/** Overall min/max loft this model can be set to across all its stamped lofts. */
export function effectiveLoftRange(club: ClubEntry): { min: number; max: number } {
  const w = loftWindows(club);
  return { min: Math.min(...w.map((x) => x.min)), max: Math.max(...w.map((x) => x.max)) };
}

/**
 * Can this club be set to ~targetLoft, and how? Returns the stamped loft to
 * start from and the hosel adjustment needed (degrees, signed), or null if the
 * club can't reach it. This is what answers "which clubs can play as a 4-wood":
 * a 15° adjustable 3-wood (±2°) returns { stamped: 15, adjustment: +1.5 } for a
 * 16.5° target; a bonded head only matches a stamped loft exactly.
 */
export function settingForLoft(
  club: ClubEntry,
  targetLoft: number,
  tolerance = 0.25
): { stamped: number; adjustment: number } | null {
  let best: { stamped: number; adjustment: number } | null = null;
  for (const w of loftWindows(club)) {
    if (targetLoft >= w.min - tolerance && targetLoft <= w.max + tolerance) {
      const adjustment = Math.round((targetLoft - w.stamped) * 10) / 10;
      if (!best || Math.abs(adjustment) < Math.abs(best.adjustment)) {
        best = { stamped: w.stamped, adjustment };
      }
    }
  }
  return best;
}

export function canCoverLoft(club: ClubEntry, targetLoft: number, tolerance = 0.25): boolean {
  return settingForLoft(club, targetLoft, tolerance) !== null;
}

export { catalog as clubCatalog };
