import { NextRequest, NextResponse } from 'next/server';
import { getCohortStats, summarizeCohort } from '@/lib/crowd';
import headsDb from '@/lib/heads.json';

export const dynamic = 'force-dynamic';

/**
 * Cohort social proof for the results page.
 *
 *   GET /api/crowd/cohort?key=<cohortKey>
 *   -> { fittings, topHead?: { id, brand, model }, topHeadShare? } | { proof: null }
 *
 * Returns nothing actionable until the cohort clears the (low) display floor.
 * The "most popular pick" fields only appear once real outcome data exists.
 */
export async function GET(req: NextRequest) {
  const key = new URL(req.url).searchParams.get('key') ?? '';
  if (!key) return NextResponse.json({ proof: null });

  let proof = null;
  try {
    proof = summarizeCohort(await getCohortStats(key));
  } catch (err) {
    console.warn('Cohort proof read failed (non-fatal):', err);
  }

  if (!proof) return NextResponse.json({ proof: null });

  // Resolve the top head id → brand/model for display, if present.
  let topHead: { id: string; brand: string; model: string } | undefined;
  if (proof.topHeadId) {
    const h = (headsDb.heads as Array<{ id: string; brand: string; model: string }>).find(
      (x) => x.id === proof!.topHeadId
    );
    if (h) topHead = { id: h.id, brand: h.brand, model: h.model };
  }

  return NextResponse.json(
    { fittings: proof.fittings, topHead, topHeadShare: proof.topHeadShare ?? null },
    { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=60' } }
  );
}
