import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FEATURES } from '@/lib/features';
import LoftCalculator from '@/components/LoftCalculator';
import { SITE_URL } from '@/lib/siteMeta';

// Parked off production for review: 404 on the live site.
const PROD = process.env.NODE_ENV === 'production';

const TITLE = 'Driver Loft Calculator — Find the Right Loft for Your Swing Speed';
const DESC =
  'Free driver loft calculator. Enter your swing speed and attack angle to find the optimal driver loft. Built on the same fitting engine that powers fit.golf\'s full-club recommendations.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESC,
  alternates: { canonical: '/guides/driver-loft-calculator' },
  openGraph: {
    title: TITLE,
    description: DESC,
    type: 'website',
    url: `${SITE_URL}/guides/driver-loft-calculator`,
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESC,
  },
  robots: { index: true, follow: true },
};

export default function LoftCalculatorPage() {
  if (PROD && !FEATURES.guides) notFound();
  // JSON-LD HowTo schema — helps Google understand this is an interactive
  // tool/guide and makes us eligible for rich results.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'How to Calculate the Right Driver Loft for Your Swing',
    description: DESC,
    totalTime: 'PT2M',
    step: [
      {
        '@type': 'HowToStep',
        name: 'Measure your club head speed',
        text: 'Use a launch monitor (Trackman, FlightScope, GCQuad) or estimate based on your typical driver carry distance. Speed in mph is the most important input.',
      },
      {
        '@type': 'HowToStep',
        name: 'Identify your attack angle',
        text: 'Attack angle is how much your club is moving down (negative) or up (positive) at impact. Most amateurs hit slightly down with a driver; hitting up adds launch and lowers spin.',
      },
      {
        '@type': 'HowToStep',
        name: 'Optionally add backspin',
        text: 'If you know your backspin rate, enter it for a more precise loft. The calculator adjusts loft up or down to keep spin in the optimal window for your speed.',
      },
      {
        '@type': 'HowToStep',
        name: 'Get your loft recommendation',
        text: 'The result shows the driver loft our engine picks for your inputs. It is a starting point to confirm on a launch monitor.',
      },
    ],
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
          <span>Driver Loft Calculator</span>
        </nav>

        <h1>Driver Loft Calculator</h1>
        <p className="prose-updated">
          Enter your swing speed and attack angle to find the optimal driver loft. Free, no signup.
        </p>

        <LoftCalculator />

        <h2>How driver loft, swing speed, and attack angle interact</h2>
        <p>
          Driver loft is the angle of the clubface at address — typically printed on the sole as
          8°, 9°, 10.5°, 12°, etc. But the loft that actually launches your ball is the{' '}
          <em>dynamic loft</em> at impact, which equals the static loft plus your attack angle.
          That&apos;s why two players with identical 10.5° drivers can produce wildly different
          launch and spin numbers.
        </p>

        <h3>Swing speed sets the baseline</h3>
        <p>
          Higher swing speeds generate more dynamic loft and spin at impact. To keep spin from
          climbing into a parachute-style high-spin pattern (which costs distance), faster players
          need less static loft. Slower players need <em>more</em> loft to achieve enough launch
          for the ball to stay in the air and carry.
        </p>

        <table className="prose-table">
          <thead>
            <tr>
              <th>Swing Speed</th>
              <th>Typical Loft Starting Point</th>
              <th>Player Profile</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>105+ mph</td>
              <td>9.0–10.5°</td>
              <td>Tour-level and low-handicap amateurs</td>
            </tr>
            <tr>
              <td>97–104 mph</td>
              <td>10.5°</td>
              <td>Strong mid-handicap, frequent player</td>
            </tr>
            <tr>
              <td>84–96 mph</td>
              <td>10.5–12°</td>
              <td>Most amateurs, scratch through mid-handicap</td>
            </tr>
            <tr>
              <td>Under 84 mph</td>
              <td>12°+</td>
              <td>Higher handicap, senior, or slower-tempo players</td>
            </tr>
          </tbody>
        </table>

        <h3>Attack angle is the multiplier</h3>
        <p>
          Attack angle has a roughly <strong>1-for-1 relationship</strong> with effective loft.
          Hitting down 4° on a 10.5° driver gives you about 6.5° of effective loft — that&apos;s
          why downhill-hitters launch low. Hitting up 4° gives you 14.5° effective — high launch,
          much lower spin. The calculator above adjusts the static loft recommendation in the
          opposite direction so your effective loft lands in the optimal window.
        </p>

        <h3>Backspin fine-tunes the answer</h3>
        <p>
          If you have access to launch monitor data, entering your backspin pulls the
          recommendation toward your real-world delivery. High-spin players get nudged lower
          (less loft to suppress spin). Low-spin players get nudged higher (more loft to maintain
          launch).
        </p>

        <h2>How accurate is this calculator?</h2>
        <p>
          This tool uses the exact algorithm that powers our full-club fitting engine — same loft
          matrix, same attack-angle adjustments, same spin corrections. The full fitting adds
          three things you don&apos;t get here: it factors in your specific head&apos;s
          adjustability range, picks a head model with launch characteristics that complement your
          loft, and pairs the right shaft. <a href="/">Get the full fitting →</a>
        </p>

        <h2>FAQ</h2>
        <div className="prose-faq">
          <h3>What if I don&apos;t know my attack angle?</h3>
          <p>
            Default to &quot;Slightly down (-2°)&quot; — this is the most common pattern for
            amateurs. Players who hit up tend to know they do (they were taught to, or they tee
            high deliberately).
          </p>

          <h3>Should I get a higher loft to add distance?</h3>
          <p>
            Not necessarily. The right loft maximizes distance by hitting the launch + spin window
            for your speed. Too much loft adds backspin, which costs roll-out distance even if
            carry is similar.
          </p>

          <h3>Can I just buy a 10.5° driver and adjust it down?</h3>
          <p>
            Most modern adjustable drivers offer ±1.5° to ±2° of static loft adjustment. If
            you&apos;re between a 9° and 10.5° head, the adjustable hosel on the 10.5° head can
            cover both. But the head&apos;s center-of-gravity (CG) is set for the marked loft —
            extreme adjustments can shift CG location and affect spin / forgiveness.
          </p>
        </div>
      </div>
    </>
  );
}
