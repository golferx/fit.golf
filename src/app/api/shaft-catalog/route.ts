import { NextResponse } from 'next/server';
import { listShaftFamilies, listCurrentHeads } from '@/lib/shaftCatalog';

export const dynamic = 'force-static';

/**
 * Picker data for the shaft tool's "current shaft" and "current driver"
 * fields: names and weights only. Static: the catalogs ship with the build.
 */
export function GET() {
  return NextResponse.json({
    shafts: listShaftFamilies().map((f) => ({
      id: f.id,
      brand: f.brand,
      model: f.model,
      weightClasses: f.weightClasses.map((w) => ({ weightClass: w.weightClass, weightG: w.weightG })),
    })),
    heads: listCurrentHeads().map((h) => ({
      id: h.id,
      brand: h.brand,
      model: h.model,
      lofts: h.lofts,
      adjustable: h.adjustable,
    })),
  });
}
