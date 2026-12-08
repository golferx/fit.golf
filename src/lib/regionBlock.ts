/**
 * Where fit.golf is not offered yet, and the notice shown there instead.
 *
 * fit.golf is offered to golfers in the United States and Canada (see the
 * Terms). European privacy law (the GDPR, the UK GDPR and Switzerland's
 * FADP) needs its own review before the site serves people there, so until
 * then visitors from those places get a short notice and none of the site:
 * no fitting, no analytics, no session replay.
 *
 * The country is the one Vercel derives from the connection's IP address
 * (the x-vercel-ip-country header). It is only compared here, never stored.
 */

export const BLOCKED_COUNTRIES: ReadonlySet<string> = new Set([
  // European Union
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  // Parts of the EU that can be geolocated on their own: Åland and the
  // French outermost regions
  'AX', 'GF', 'GP', 'MQ', 'RE', 'YT', 'MF',
  // The rest of the European Economic Area
  'IS', 'LI', 'NO',
  // The United Kingdom and Switzerland
  'GB', 'CH',
]);

/** Server-to-server routes that must work wherever the caller is: Awin's
 *  sale reports and Vercel's scheduled jobs. No visitor uses these. */
const ALWAYS_OPEN = ['/api/awin-conversion', '/api/cron/'];

export function isRegionBlocked(country: string | null | undefined, pathname: string): boolean {
  if (!country) return false; // local development, or Vercel couldn't tell
  if (ALWAYS_OPEN.some((p) => pathname === p || pathname.startsWith(p))) return false;
  return BLOCKED_COUNTRIES.has(country.toUpperCase());
}

export const REGION_BLOCK_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>fit.golf isn't available here yet</title>
<style>
  body { margin: 0; background: #fff; color: #141414; font: 18px/1.6 Georgia, "Times New Roman", serif; }
  main { max-width: 620px; margin: 0 auto; padding: 56px 20px; }
  h1 { font-size: 30px; line-height: 1.15; margin: 0 0 18px; }
  p { margin: 0 0 14px; }
  .meta { color: #545454; font-size: 15px; }
  a { color: #0645ad; }
</style>
</head>
<body>
<main>
  <h1>fit.golf isn't available where you are yet</h1>
  <p>fit.golf is a free golf club fitting tool for golfers in the United States and Canada. It isn't offered in the European Union, the European Economic Area, the United Kingdom or Switzerland for now.</p>
  <p class="meta">Questions: <a href="mailto:info@golferx.io">info@golferx.io</a></p>
</main>
</body>
</html>
`;

/**
 * Quebec's privacy law (Law 25) wants technology that can profile people
 * off by default, so PostHog (events and session replay) doesn't load for
 * visitors Vercel places in Quebec. Vercel's anonymous page counts still
 * run. Region comes from x-vercel-ip-country-region ("QC"); it is compared,
 * never stored. No country header (local development) means allowed.
 */
export function productAnalyticsAllowed(
  country: string | null | undefined,
  region: string | null | undefined
): boolean {
  if (!country) return true;
  return !(country.toUpperCase() === 'CA' && (region ?? '').toUpperCase() === 'QC');
}
