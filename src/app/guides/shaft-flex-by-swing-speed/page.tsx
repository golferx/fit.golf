import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FEATURES } from '@/lib/features';
import FlexFinder from '@/components/FlexFinder';
import { SITE_URL } from '@/lib/siteMeta';

// Parked off production for review: 404 on the live site.
const PROD = process.env.NODE_ENV === 'production';

const TITLE = 'Driver Shaft Flex Chart by Swing Speed — Free Reference';
const DESC =
  'Find the right driver shaft flex for your swing speed. Free reference chart covering X-Stiff, Stiff, Regular, Senior, and Ladies flex by mph, with weight ranges and tempo guidance.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESC,
  alternates: { canonical: '/guides/shaft-flex-by-swing-speed' },
  openGraph: {
    title: TITLE,
    description: DESC,
    type: 'website',
    url: `${SITE_URL}/guides/shaft-flex-by-swing-speed`,
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESC,
  },
  robots: { index: true, follow: true },
};

export default function FlexBySpeedPage() {
  if (PROD && !FEATURES.guides) notFound();
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: TITLE,
    description: DESC,
    author: {
      '@type': 'Organization',
      name: 'fit.golf',
    },
    publisher: {
      '@type': 'Organization',
      name: 'fit.golf',
      logo: {
        '@type': 'ImageObject',
        url: `${SITE_URL}/icon.svg`,
      },
    },
    mainEntityOfPage: `${SITE_URL}/guides/shaft-flex-by-swing-speed`,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <div className="fit-prose">
        <nav className="guide-breadcrumb" aria-label="Breadcrumb">
          <a href="/">Home</a> &rsaquo; <a href="/guides">Guides</a> &rsaquo;{' '}
          <span>Shaft Flex by Swing Speed</span>
        </nav>

        <h1>Driver Shaft Flex by Swing Speed</h1>
        <p className="prose-updated">
          Enter your speed for a flex + weight recommendation, or use the chart below as a quick
          reference.
        </p>

        <FlexFinder />

        <h2>Flex chart — driver swing speed to shaft flex</h2>
        <table className="prose-table">
          <thead>
            <tr>
              <th>Club Head Speed</th>
              <th>Recommended Flex</th>
              <th>Carry (Typical)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>105+ mph</td>
              <td>X-Stiff (X)</td>
              <td>270+ yards</td>
            </tr>
            <tr>
              <td>97–104 mph</td>
              <td>Stiff (S)</td>
              <td>240–270 yards</td>
            </tr>
            <tr>
              <td>84–96 mph</td>
              <td>Regular (R)</td>
              <td>210–250 yards</td>
            </tr>
            <tr>
              <td>72–83 mph</td>
              <td>Senior (A)</td>
              <td>180–215 yards</td>
            </tr>
            <tr>
              <td>Under 72 mph</td>
              <td>Ladies (L)</td>
              <td>Under 195 yards</td>
            </tr>
          </tbody>
        </table>

        <h2>Shaft weight by club speed</h2>
        <p>
          The weight window the fitting engine uses, for the driver fit and the shaft tool alike.
          A hard transition moves it up 5 g; a smooth one moves it down 5 g.
        </p>
        <table className="prose-table">
          <thead>
            <tr>
              <th>Club Head Speed</th>
              <th>Weight Window</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>110+ mph</td><td>65–80 g</td></tr>
            <tr><td>100–109 mph</td><td>60–72 g</td></tr>
            <tr><td>90–99 mph</td><td>55–68 g</td></tr>
            <tr><td>80–89 mph</td><td>50–62 g</td></tr>
            <tr><td>Under 80 mph</td><td>40–55 g</td></tr>
          </tbody>
        </table>

        <h2>Why flex matters more than most golfers realize</h2>
        <p>
          Shaft flex controls how much the shaft bends during your downswing. The right flex
          loads and unloads at the right moment — too stiff and you fight the head delivery,
          losing distance and control. Too soft and the head whips through inconsistently, kicking
          the face open or closed depending on tempo.
        </p>
        <p>
          The most common amateur mistake is playing one flex stiffer than the swing speed
          suggests — usually because they bought a driver in a shop without measured fitting and
          assumed &quot;Stiff is what better players use.&quot; A flex that&apos;s too stiff for your
          speed usually costs launch and carry, and can widen your misses.
        </p>

        <h3>Tempo nudges the boundary cases</h3>
        <p>
          The 95–100 mph range is the Stiff/Regular border, and 102–106 is the Stiff/X-Stiff
          border. <strong>Tempo matters as much as speed</strong> in those zones:
        </p>
        <ul>
          <li>
            <strong>Aggressive / hard-transition swingers</strong> — go one flex up. The
            harder load demands more stiffness.
          </li>
          <li>
            <strong>Smooth / fluid-tempo swingers</strong> — stay at the lower flex even if speed
            says otherwise. The shaft has time to load fully.
          </li>
          <li>
            <strong>Moderate / balanced swingers</strong> — go by the chart.
          </li>
        </ul>

        <h3>Weight is the second variable</h3>
        <p>
          Within a flex, weight tunes feel and trajectory. Heavier shafts (within reason for your
          speed) tighten dispersion at the cost of a few mph; lighter shafts add club-head speed
          but can feel unstable for stronger players. The weight windows above are where the engine
          looks first — a few grams either side is fine, but don&apos;t jump two rows.
        </p>

        <h2>How to actually measure your swing speed</h2>
        <ul>
          <li>
            <strong>Launch monitor at a fitting</strong> (Trackman, FlightScope, GCQuad) — the
            gold standard. Most golf retailers offer free swing-speed reads on weekends.
          </li>
          <li>
            <strong>Indoor simulators</strong> — Topgolf, X-Golf, indoor ranges with TrackMan
            display speeds.
          </li>
          <li>
            <strong>Consumer launch monitors</strong> — Garmin R10, Rapsodo, Mevo+ all give
            reasonable swing-speed reads.
          </li>
          <li>
            <strong>Estimate from distance</strong> — a quick rule of thumb is{' '}
            <em>carry distance × 0.4 = club head speed</em>. Carries 230? You&apos;re about 92
            mph. Imprecise but in the ballpark.
          </li>
        </ul>

        <h2>Beyond flex — the full fitting</h2>
        <p>
          Flex narrows down maybe 30% of shaft selection. The other 70% is the specific shaft
          model — its launch profile, spin character, kick point, torque, and how the bend profile
          loads. Two Stiff-flex shafts can produce wildly different ball flights.{' '}
          <a href="/">Our free fitting</a> picks specific shaft models (Ventus, HZRDUS, Diamana,
          etc.) matched to your tempo and launch needs — flex alone isn&apos;t enough.
        </p>
      </div>
    </>
  );
}
