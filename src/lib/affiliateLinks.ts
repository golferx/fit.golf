/**
 * Affiliate link builder for fit.golf.
 *
 * Multi-retailer system:
 * - Each product can have 0-N affiliateLinks entries
 * - Each entry specifies retailer + productUrl
 * - This module wraps the productUrl in the correct tracking
 *   network URL (Awin, ShareASale, etc.) based on retailer config
 * - If no affiliateLinks are set, falls back to a tracked URL on the
 *   default retailer (2nd Swing). A shaft gets a link only when 2nd Swing
 *   has an exact filter for it (secondSwingFilters.json); otherwise none.
 */

import secondSwingFilters from './secondSwingFilters.json';

export interface AffiliateLink {
  retailer: string;       // a key of RETAILERS, e.g. "2ndswing"
  productUrl: string;     // Deep link to the product page (no tracking wrapper)
}

export interface RetailerConfig {
  id: string;
  name: string;
  searchBaseUrl: string;  // For fallback search URLs when no product link exists
  network: 'awin' | 'shareasale' | 'direct';
  merchantId?: string;    // Awin merchant ID or ShareASale merchant ID
}

// ─── Retailer registry ──────────────────────────────────────────────
// Merchant IDs are set here (stable values). Your publisher/affiliate ID
// lives in environment variables (NEXT_PUBLIC_AWIN_AFFID).
export const RETAILERS: Record<string, RetailerConfig> = {
  '2ndswing': {
    id: '2ndswing',
    name: '2nd Swing',
    // Fallback search URL — only used if product URL generation fails entirely
    searchBaseUrl: 'https://www.2ndswing.com/',
    network: 'awin',
    merchantId: '95935',
  },
  // More retailers can be added here without changing the components.
};

// ─── 2nd Swing URL pattern builders ─────────────────────────────────
// Observed URL structures from 2nd Swing:
//   Drivers: /golf-clubs/drivers/{brand}-{model}-driver/{model}-dvr
//   Shafts:  /accessories/driver-shafts/{brand}-{model}-driver-shaft/...-dst
//              (second slug is abbreviated & not pattern-predictable)
//   Balls:   /accessories/golf-balls/{brand}-{model}-golf-balls/...
//
// For drivers we can generate working product URLs. For shafts and balls,
// the abbreviated second slug is unreliable — we fall back to category
// browse pages which are guaranteed to resolve on 2nd Swing.

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/\+/g, 'plus')           // "VeloCore+" → "velocoreplus"
    .replace(/['"&]/g, '')            // strip apostrophes, quotes, ampersands
    .replace(/\s+/g, '-')             // spaces → hyphens
    .replace(/[^a-z0-9\-]/g, '')      // strip anything else
    .replace(/-+/g, '-')              // collapse multiple hyphens
    .replace(/^-+|-+$/g, '');         // trim leading/trailing hyphens
}

/** Build a 2nd Swing product URL for a driver head (predictable pattern) */
function build2ndSwingDriverUrl(brand: string, model: string): string {
  const brandSlug = slugify(brand);
  const modelSlug = slugify(model);
  return `https://www.2ndswing.com/golf-clubs/drivers/${brandSlug}-${modelSlug}-driver/${modelSlug}-dvr`;
}

/**
 * Shaft URLs on 2nd Swing have an unpredictable second slug, and its
 * category pages ignore a `?q=` search. What does work is the category
 * page's own filters: brand + model, plus "Used" for a shaft no longer made.
 * The exact filter values (case-sensitive, often spelled differently from
 * ours) are checked against 2nd Swing and kept in secondSwingFilters.json.
 * No exact value means no link: a generic shafts page helps nobody.
 */
const SHAFT_FILTERS: Record<string, { brand: string; model: string }> = secondSwingFilters.shafts;

export function build2ndSwingShaftUrl(brand: string, line: string, usedOnly: boolean): string | null {
  const f = SHAFT_FILTERS[`${brand}|${line}`];
  if (!f) return null;
  const params = new URLSearchParams({ g2_brand: f.brand, g2_model: f.model });
  if (usedOnly) params.set('new_used_filter', 'Used');
  return `https://www.2ndswing.com/accessories/driver-shafts?${params.toString()}`;
}

/**
 * Golf balls on 2nd Swing have brand-level category pages — much better
 * UX than a generic search since the user lands on that brand's full
 * lineup (e.g. Titleist Pro V1 + Pro V1x + AVX + Velocity all together).
 *
 * Pattern: /accessories/{brand-slug}-golf-balls
 *
 * Examples:
 *   /accessories/titleist-golf-balls
 *   /accessories/taylormade-golf-balls
 *   /accessories/callaway-golf-balls
 */
function build2ndSwingBallBrandUrl(brand: string): string {
  const brandSlug = slugify(brand);
  return `https://www.2ndswing.com/accessories/${brandSlug}-golf-balls`;
}

/**
 * Bag-fitter club URLs (fairway woods, hybrids, utility irons). Same rule as
 * shafts: the category page's brand + model filter, checked against 2nd
 * Swing and kept in secondSwingFilters.json by club id. Mini drivers live
 * under drivers; utility irons have no page of their own, so they use the
 * all-clubs page with 2nd Swing's "Utility Iron" category filter.
 */
const CLUB_FILTERS: Record<string, { path: string; brand: string; model: string; category?: string }> =
  secondSwingFilters.clubs;

export function build2ndSwingClubUrl(clubId: string | undefined): string | null {
  const f = clubId ? CLUB_FILTERS[clubId] : undefined;
  if (!f) return null;
  const params = new URLSearchParams();
  if (f.category) params.set('g2_category', f.category);
  params.set('g2_brand', f.brand);
  params.set('g2_model', f.model);
  return `https://www.2ndswing.com${f.path}?${params.toString()}`;
}

// Order retailers appear in the UI when multiple are present.
// The first one becomes the primary "Shop" button; others appear
// as "Also available at: ..." below.
export const RETAILER_PRIORITY: string[] = ['2ndswing'];

// ─── SubID tracking ────────────────────────────────────────────────
// Click tracking attached to each affiliate URL: one reference saying which
// product was clicked and where it ranked. Awin reports it as clickref (SubID
// 1); ShareASale uses the `afftrack` parameter for the same purpose.
//
//   clickref = <productType>_<rank>_<productId>
//     e.g. "head_rank1_ping-g440-max" / "ball_tour2_prov1x" / "shaft_aftermarket2_ventus-black-6"
//
// Nothing that identifies the visitor or their fitting session goes into a
// link: no session id, no email, no measurements.
export interface TrackingContext {
  productType:
    | 'head'
    | 'shaft'
    | 'ball'
    | 'stock-shaft'
    | 'fitter'
    // Bag-fitter pick categories — separate values so affiliate reports
    // can break clicks down by which bag chunk drove them.
    | 'fairway-wood'
    | 'hybrid'
    | 'utility-iron';
  productId?: string;         // e.g. "ping-g440-max"
  rank?: number;              // 1-indexed position in the recommendation list
  rankLabel?: string;         // e.g. "tour", "premium", "aftermarket", "stock",
                              // or for bag clubs: "topSlot", "secondary1",
                              // "secondary2", "longIron", "topSlotAlt", etc.
}

function buildSubIds(ctx?: TrackingContext): { clickref: string } {
  if (!ctx) return { clickref: '' };
  const rankSegment = ctx.rank
    ? `${ctx.rankLabel ?? 'rank'}${ctx.rank}`
    : ctx.rankLabel ?? '';
  const clickref = [ctx.productType, rankSegment, ctx.productId]
    .filter(Boolean)
    .join('_')
    // Clean up: affiliates dislike special chars in SubIDs
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 100);
  return { clickref };
}

// ─── Network URL wrappers ───────────────────────────────────────────
function wrapAwin(
  productUrl: string,
  merchantId: string,
  affId: string,
  tracking?: TrackingContext
): string {
  const encoded = encodeURIComponent(productUrl);
  const { clickref } = buildSubIds(tracking);
  const subIdParams = clickref ? `clickref=${encodeURIComponent(clickref)}` : '';
  const base = `https://www.awin1.com/cread.php?awinmid=${merchantId}&awinaffid=${affId}`;
  return subIdParams ? `${base}&${subIdParams}&ued=${encoded}` : `${base}&ued=${encoded}`;
}

function wrapShareASale(
  productUrl: string,
  merchantId: string,
  affId: string,
  tracking?: TrackingContext
): string {
  const encoded = encodeURIComponent(productUrl);
  const { clickref } = buildSubIds(tracking);
  const afftrack = clickref ? encodeURIComponent(clickref) : '';
  return `https://www.shareasale.com/r.cfm?u=${affId}&b=0&m=${merchantId}&afftrack=${afftrack}&urllink=${encoded}`;
}

/** Convert a raw product URL to a tracked affiliate URL for the given retailer */
export function wrapWithAffiliate(
  productUrl: string,
  retailer: RetailerConfig,
  tracking?: TrackingContext
): string {
  const awinAffId = process.env.NEXT_PUBLIC_AWIN_AFFID;
  const shareasaleAffId = process.env.NEXT_PUBLIC_SHAREASALE_AFFID;

  if (retailer.network === 'awin' && retailer.merchantId && awinAffId) {
    return wrapAwin(productUrl, retailer.merchantId, awinAffId, tracking);
  }
  if (retailer.network === 'shareasale' && retailer.merchantId && shareasaleAffId) {
    return wrapShareASale(productUrl, retailer.merchantId, shareasaleAffId, tracking);
  }
  // No affiliate config — return raw URL
  return productUrl;
}

// ─── Public API ─────────────────────────────────────────────────────
export interface ProductInfo {
  brand: string;
  model: string;
  type:
    | 'head'
    | 'shaft'
    | 'ball'
    // Bag-fitter club categories. Map 1:1 to ClubEntry['category'] in
    // src/lib/types.ts so the bag API can pass through without remapping.
    | 'fairway-wood'
    | 'hybrid'
    | 'utility-iron';
  affiliateLinks?: AffiliateLink[];
  /** Bag-fit clubs: the club id in clubs.json, for the 2nd Swing filter. */
  id?: string;
  /** Shafts: the line (the shaft without its weight), for the 2nd Swing filter. */
  line?: string;
  /** Shafts no longer made: link to used copies only. */
  usedOnly?: boolean;
}

export interface ShopLink {
  retailerName: string;
  url: string;
  isPrimary: boolean;
}

/**
 * Build the default 2nd Swing URL for a product when no explicit
 * affiliateLinks entry is configured.
 * - Drivers: predictable product URL (resolves for every head in heads.json)
 * - Shafts and bag-fit clubs: the category page filtered to exactly that
 *   product, or null when 2nd Swing has no exact filter for it
 * - Balls: the brand's ball page
 */
function buildDefault2ndSwingUrl(product: ProductInfo): string | null {
  if (product.type === 'head') {
    return build2ndSwingDriverUrl(product.brand, product.model);
  }
  if (product.type === 'shaft') {
    return build2ndSwingShaftUrl(product.brand, product.line ?? product.model, !!product.usedOnly);
  }
  if (product.type === 'ball') {
    return build2ndSwingBallBrandUrl(product.brand);
  }
  if (product.type === 'fairway-wood' || product.type === 'hybrid' || product.type === 'utility-iron') {
    return build2ndSwingClubUrl(product.id);
  }
  return 'https://www.2ndswing.com/';
}

/**
 * Returns a sorted list of shop links for a product.
 * - First entry is the primary (displayed as the main "Shop" button)
 * - Subsequent entries are secondary (displayed as small "Also at" links)
 * - If the product has no affiliate links defined, generates a default
 *   2nd Swing URL using the observed URL pattern for that product type
 * - tracking context (optional) attaches SubIDs to every affiliate URL
 *   so clicks can be attributed to specific products/rank/session
 */
export function getShopLinks(
  product: ProductInfo,
  _flex?: string,
  tracking?: TrackingContext
): ShopLink[] {
  // If the product has explicit affiliate links, use them
  if (product.affiliateLinks && product.affiliateLinks.length > 0) {
    const sorted = [...product.affiliateLinks].sort((a, b) => {
      const ai = RETAILER_PRIORITY.indexOf(a.retailer);
      const bi = RETAILER_PRIORITY.indexOf(b.retailer);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });

    return sorted
      .map((link, i) => {
        const retailer = RETAILERS[link.retailer];
        if (!retailer) return null;
        return {
          retailerName: retailer.name,
          url: wrapWithAffiliate(link.productUrl, retailer, tracking),
          isPrimary: i === 0,
        };
      })
      .filter((x): x is ShopLink => x !== null);
  }

  // Fallback: build a default 2nd Swing URL using the appropriate pattern
  const defaultRetailer = RETAILERS['2ndswing'];
  const defaultUrl = buildDefault2ndSwingUrl(product);
  if (!defaultUrl) return [];
  return [
    {
      retailerName: defaultRetailer.name,
      url: wrapWithAffiliate(defaultUrl, defaultRetailer, tracking),
      isPrimary: true,
    },
  ];
}

/**
 * Convenience: returns just the primary shop URL.
 * Use when you only need a single link (e.g. main CTA button).
 */
export function buildAffiliateUrl(
  product: ProductInfo,
  flex?: string,
  tracking?: TrackingContext
): string | null {
  const links = getShopLinks(product, flex, tracking);
  return links[0]?.url ?? null;
}
