import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FEATURES } from '@/lib/features';
import { SITE_URL } from '@/lib/siteMeta';

// Parked off production for review. Renders only in non-production;
// returns 404 on the live site.
const PROD = process.env.NODE_ENV === 'production';

const TITLE = 'Golf Fitting Guides — Free Tools & Reference';
const DESC =
  'Free reference guides for driver fitting: loft calculator, shaft flex chart, and other tools built on the same engine that powers fit.golf recommendations.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESC,
  alternates: { canonical: '/guides' },
  openGraph: {
    title: TITLE,
    description: DESC,
    type: 'website',
    url: `${SITE_URL}/guides`,
  },
  robots: { index: true, follow: true },
};

const guides = [
  {
    href: '/guides/driver-loft-calculator',
    title: 'Driver Loft Calculator',
    description:
      'Find the optimal driver loft for your swing speed and attack angle. Interactive — same engine that powers our full fittings.',
    cta: 'Open calculator →',
  },
  {
    href: '/guides/shaft-flex-by-swing-speed',
    title: 'Shaft Flex by Swing Speed',
    description:
      'The flex/weight chart, plus a quick finder. X-Stiff, Stiff, Regular, Senior, and Ladies — with tempo guidance for borderline speeds.',
    cta: 'See the chart →',
  },
];

export default function GuidesIndexPage() {
  if (PROD && !FEATURES.guides) notFound();
  return (
    <>
      <div className="fit-prose">
        <nav className="guide-breadcrumb" aria-label="Breadcrumb">
          <a href="/">Home</a> &rsaquo; <span>Guides</span>
        </nav>

        <h1>Fitting Guides</h1>
        <p className="prose-updated">
          Free reference tools you can use without entering a full fitting.
        </p>

        <div className="guides-grid">
          {guides.map((g) => (
            <a key={g.href} href={g.href} className="guides-card">
              <h2 className="guides-card-title">{g.title}</h2>
              <p className="guides-card-desc">{g.description}</p>
              <span className="guides-card-cta">{g.cta}</span>
            </a>
          ))}
        </div>

        <h2 className="guides-section-h2">Want the full fitting?</h2>
        <p>
          The guides above answer one question at a time. The full fitting matches you to specific
          driver heads, stock + aftermarket shafts, and golf balls — analyzing 8+ factors at once
          using your launch monitor data or self-reported numbers.{' '}
          <a href="/">Start your free fitting →</a>
        </p>
      </div>
    </>
  );
}
