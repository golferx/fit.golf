import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/safeEqual';
import { RETENTION_SECONDS } from '@/lib/retention';
import { getKv } from '@/lib/kv';

export const maxDuration = 10;
export const dynamic = 'force-dynamic';

/**
 * Awin conversion postback (Server-to-Server tracking).
 *
 * Awin POSTs/GETs this endpoint when a tracked click results in a
 * sale at a partner retailer. We store the conversion record in KV
 * with the clickref SubID from the original click (which product was
 * clicked and where it ranked). Links carry no session id, so a sale is
 * never tied back to a fitting or a visitor.
 *
 * Awin calls this a Transaction Notification. Configure it in the Awin
 * publisher interface → Toolbox → Transaction Notifications (one setting for
 * the whole account): Call-back URL as below, Call-back method GET, Product
 * Data and Click Source Data unticked (this route reads neither).
 *
 * Call-back URL to paste into Awin (replace SECRET with the value of the
 * AWIN_WEBHOOK_SECRET env var):
 *
 *   https://fit.golf/api/awin-conversion
 *     ?secret=SECRET
 *     &awinmid=!!!merchantId!!!
 *     &awinaffid=!!!affiliateId!!!
 *     &clickref=!!!clickRef!!!
 *     &txid=!!!transactionId!!!
 *     &saleamount=!!!transactionAmount!!!
 *     &commission=!!!commission!!!
 *     &currency=!!!transactionCurrency!!!
 *     &txdate=!!!transactionDate!!!
 *
 * Awin replaces each !!!placeholder!!! (case-sensitive) at postback time; see
 * https://help.awin.com/developers/docs/transaction-notifications. Awin's
 * notification has no status or voucher placeholder, so a conversion is
 * stored as "pending" unless a status is passed.
 *
 * Accepts both GET and POST (Awin's Call-back method setting). Auth via ?secret= query
 * param matched against AWIN_WEBHOOK_SECRET env var.
 */

interface AwinConversion {
  id: string;
  receivedAt: string;
  // From Awin
  awinTransactionId?: string;
  awinmid?: string;          // Merchant ID (95935 = 2nd Swing)
  awinaffid?: string;        // Our Awin publisher ID (from NEXT_PUBLIC_AWIN_AFFID)
  clickref?: string;         // SubID 1 — productType_rank_productId format
  clickref2?: string;        // legacy: links before Oct 2026 carried a session id here; no longer stored
  saleAmount: number;
  commission: number;
  currency: string;
  transactionDate?: string;
  status: string;            // pending | approved | declined
  voucherCode?: string;
  // Parsed from clickref for analytics
  productType?: string;
  productId?: string;
  rank?: number;
  rankLabel?: string;
  // Raw query params for debugging
  rawParams?: Record<string, string>;
}

/**
 * Parse our SubID 1 format: {productType}_{rankLabel}{rank}_{productId}
 *   e.g. "head_rank1_ping-g440-max"
 *        "ball_tour3_zstar-xv"
 *        "shaft_aftermarket2_ventus-black-6"
 */
function parseClickref(clickref?: string): {
  productType?: string;
  productId?: string;
  rank?: number;
  rankLabel?: string;
} {
  if (!clickref) return {};
  const parts = clickref.split('_');
  if (parts.length < 3) return {};
  const productType = parts[0];
  const rankSegment = parts[1];
  const productId = parts.slice(2).join('_');
  // rankSegment is like "rank1", "tour3", "aftermarket2"
  const rankMatch = rankSegment.match(/^([a-z\-]+?)(\d+)$/);
  if (rankMatch) {
    return {
      productType,
      productId,
      rankLabel: rankMatch[1],
      rank: parseInt(rankMatch[2], 10),
    };
  }
  return { productType, productId, rankLabel: rankSegment };
}

function parseNumber(value: string | null | undefined): number {
  if (!value) return 0;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

async function handle(req: NextRequest, params: URLSearchParams) {
  const expectedSecret = process.env.AWIN_WEBHOOK_SECRET;
  const providedSecret = params.get('secret');

  // Fail closed: with no secret configured, anyone could post fake conversions,
  // which feed the crowd purchase counts. Refuse rather than run unguarded.
  if (!expectedSecret) {
    console.error('Awin webhook: AWIN_WEBHOOK_SECRET not configured — refusing');
    return NextResponse.json(
      { error: 'AWIN_WEBHOOK_SECRET not configured — refusing to accept unauthenticated postbacks.' },
      { status: 500 }
    );
  }

  // The secret is a query param because Awin's postback fires a preconfigured
  // URL and cannot send custom headers — inherent to the webhook, low blast
  // radius (worst case is a forged conversion ping). Compared in constant time.
  if (!providedSecret || !safeEqual(providedSecret, expectedSecret)) {
    console.warn('Awin webhook: invalid or missing secret');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Optional sanity-check: confirm this is for our merchant + publisher
  const awinmid = params.get('awinmid') ?? undefined;
  const awinaffid = params.get('awinaffid') ?? undefined;
  if (awinaffid && awinaffid !== process.env.NEXT_PUBLIC_AWIN_AFFID) {
    console.warn('Awin webhook: affiliate ID mismatch', { awinaffid });
    // Don't reject — log and continue. Some test postbacks may use
    // different IDs.
  }

  const clickref = params.get('clickref') ?? undefined;
  const parsed = parseClickref(clickref);

  const conversion: AwinConversion = {
    id: Math.random().toString(36).slice(2, 12),
    receivedAt: new Date().toISOString(),
    awinTransactionId: params.get('txid') ?? params.get('transactionid') ?? params.get('transactionId') ?? undefined,
    awinmid,
    awinaffid,
    clickref,
    saleAmount: parseNumber(params.get('saleamount') ?? params.get('saleAmount') ?? params.get('salevalue')),
    commission: parseNumber(params.get('commission')),
    currency: params.get('currency') ?? 'USD',
    transactionDate: params.get('txdate') ?? params.get('transactionDate') ?? undefined,
    status: params.get('status') ?? params.get('validation') ?? 'pending',
    voucherCode: params.get('voucher') ?? params.get('voucherCode') ?? undefined,
    ...parsed,
    // Everything Awin sent, minus our webhook secret, which must never be stored.
    rawParams: Object.fromEntries([...params.entries()].filter(([k]) => k !== 'secret')),
  };

  // Persist to KV
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    try {
      const kv = await getKv();

      // Full record
      await kv.set(`awin:conversion:${conversion.id}`, JSON.stringify(conversion));

      // Global list (newest first)
      await kv.lpush('awin:all', conversion.id);

      // Index by product (so we know which products convert best)
      if (conversion.productId) {
        await kv.lpush(`awin:by-product:${conversion.productId}`, conversion.id);
      }

      // Index by status (for filtering pending vs approved later)
      await kv.lpush(`awin:by-status:${conversion.status}`, conversion.id);

    } catch (kvError) {
      console.warn('KV conversion storage failed (non-fatal):', kvError);
    }
  } else {
    // KV not configured — log it so we don't lose the data entirely
    console.info('Awin conversion received (KV not configured):', conversion);
  }

  // Awin only checks for HTTP 200 — body content doesn't matter to them
  return NextResponse.json({ ok: true, id: conversion.id });
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  return handle(req, url.searchParams);
}

export async function POST(req: NextRequest) {
  // Awin can also POST. Support both form-encoded and JSON bodies.
  const contentType = req.headers.get('content-type') ?? '';
  let params: URLSearchParams;

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const text = await req.text();
    params = new URLSearchParams(text);
  } else if (contentType.includes('application/json')) {
    const body = await req.json();
    params = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) {
      if (v != null) params.append(k, String(v));
    }
  } else {
    // Fallback to query string parsing
    const url = new URL(req.url);
    params = url.searchParams;
  }

  return handle(req, params);
}
