/**
 * Shared fit.golf site metadata constants. Kept in one place so the
 * root layout (default metadata) and the homepage (JSON-LD) stay in sync.
 */
// The one place the site's address is set. Production sets
// NEXT_PUBLIC_SITE_URL; the fallback is the same address.
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://fit.golf';
export const SITE_DESCRIPTION =
  'Free driver, shaft and top-of-bag fitting you can check. Enter your launch-monitor numbers: fit.golf shows the launch, spin and descent window for your speed and attack angle, scores every driver and shaft against it, and shows each step with the code that produced it. Ranking is agnostic to brand, price and influence.';

/** The public repository, from the open-source flip on (FEATURES.publicRepo). */
export const REPO_URL = 'https://github.com/golferx/fit.golf';
