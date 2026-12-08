/**
 * Features hidden for the public launch. Each comes back as its own release.
 *
 * Off means the UI is gone and the API route returns 404, so nothing is
 * collected. Turning one back on also means restoring what the Privacy Policy
 * says it collects (see the commit that turned these off for the removed text).
 */
export const FEATURES = {
  /** Fitter network: the waitlist, fitter nominations and fitter applications
   *  (Results "Join the Network" → FitterModal; /api/waitlist, /api/referral). */
  fitterNetwork: false,
  /** "Suggest a Feature": the /feedback page and /api/feedback. */
  feedback: false,
  /** /guides (driver loft calculator, shaft flex by swing speed). Off hides
   *  them in production only; they still render in development and previews
   *  so they can be reviewed. */
  guides: false,
  /** The public GitHub repository exists (the open-source flip). Off: the
   *  header's Source code and Data links go to the method page instead of a
   *  repository visitors can't open yet. */
  publicRepo: true,
} as const;
