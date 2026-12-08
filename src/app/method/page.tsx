import type { Metadata } from 'next';
import { sourceOf } from '@/lib/sourceExcerpt';
import { SpecTable } from '@/components/blocks/Tables';
import {
  getLaunchTargets,
  getSpinTargets,
  getDescentTargets,
  apexCheck,
  targetWeightWindow,
  speedToFlex,
  GRINT_CAP,
  LOFT_MIN,
  LOFT_MAX,
} from '@/lib/fittingEngine';
import { CROWD_PRIOR_BOUND } from '@/lib/crowd';
import { FEATURES } from '@/lib/features';
import { REPO_URL } from '@/lib/siteMeta';

export const metadata: Metadata = {
  title: 'Method',
  description:
    'How fit.golf fits a driver and shaft: the launch, spin and descent window, the loft, the head and shaft scoring, and how ties are ordered, with the code that does each step.',
  alternates: { canonical: '/method' },
};
export const dynamic = 'force-static';

const ENGINE = 'lib/fittingEngine.ts';
const SHAFTS = 'lib/shaftFitEngine.ts';

function Code({ file, names }: { file: string; names: string[] }) {
  return (
    <>
      <p className="fit-meta">From <span className="fit-ref">src/{file}</span>:</p>
      <pre className="fit-code">{names.map((n) => sourceOf(file, n)).join('\n\n')}</pre>
    </>
  );
}

function Long({ file, name, label }: { file: string; name: string; label: string }) {
  return (
    <details className="fit-details">
      <summary>{label}</summary>
      <Code file={file} names={[name]} />
    </details>
  );
}

export default function MethodPage() {
  const speeds = [115, 105, 95, 85, 75, 65];
  const aoas = [-5, -3, 0, 3, 5];
  const deg = (n: number) => (n < 0 ? `−${-n}°` : n > 0 ? `+${n}°` : 'level');
  const rpm = (n: number) => n.toLocaleString('en-US');
  return (
    <main className="fit-main fit-main-wide">
      <h1 className="fit-title">Method</h1>
      <p className="fit-lede">
        A driver fit runs four steps: the window, the loft, the heads and the shaft. Each section below says what the step does
        and shows the code that does it, read from the source when this page was built.
      </p>

      <section className="fit-step" id="window">
        <h2>The launch, spin and descent window</h2>
        <p>
          The best launch and spin for a driver depend on ball speed and attack angle together. Each degree of upward attack
          angle raises the best launch by about 0.65° and lowers the best spin by about 80 rpm, and faster ball speeds want a
          little less launch. Each window is a target ±1.5° for launch and ±300 rpm for spin. Ball speed is the measured one
          when your report has it, otherwise club speed × 1.45; with no attack angle, the typical delivery for your speed
          stands in and the page says so.
        </p>
        <SpecTable
          label="Launch window by club speed and attack angle"
          head={['Club speed', 'Launch, −3° attack', 'Level', '+3° attack']}
          rows={speeds.map((mph) => [
            `${mph} mph`,
            ...[-3, 0, 3].map((a) => {
              const w = getLaunchTargets(mph, a);
              return `${w.lo}–${w.hi}°`;
            }),
          ])}
        />
        <SpecTable
          label="Spin window by attack angle"
          head={['Attack angle', 'Spin window']}
          rows={aoas.map((a) => {
            const w = getSpinTargets(a);
            return [deg(a), `${rpm(w.lo)}–${rpm(w.hi)} rpm`];
          })}
        />
        <p>
          Descent (landing) angle and apex follow club speed. Firm ground moves the descent window 1° shallower and soft ground
          1° steeper.
        </p>
        <SpecTable
          label="Descent window and apex range by club speed"
          head={['Club speed', 'Descent window', 'Apex range (a check)']}
          rows={speeds.map((mph) => {
            const d = getDescentTargets(mph);
            const a = apexCheck(0, mph);
            return [`${mph} mph`, `${d.lo}–${d.hi}°`, `${a.lo}–${a.hi} ft`];
          })}
        />
        <p>
          These are our own lines, fitted to publicly available launch-monitor optimisation data and checked against tour
          averages and robot carry tests. The window widths and the 1° ground shift are our own calls. A learned shift can move
          a window as fitting data accumulates; with no data it is zero. Launch and spin come first; descent decides only when
          they are inside their windows, and apex is shown as a check, never scored. More in{' '}
          <span className="fit-ref">docs/fitting/flight-windows.md</span>.
        </p>
        <Code file={ENGINE} names={['WINDOW', 'launchTarget', 'spinTarget', 'getLaunchTargets', 'getSpinTargets', 'getDescentTargets', 'apexCheck']} />
      </section>

      <section className="fit-step" id="loft">
        <h2>The loft</h2>
        <p>
          The loft surface gives a starting loft from your club speed and attack angle. Then, in order: spin more than 300 rpm
          outside its window moves it 0.5° to 1.5°. Measured launch more than 1.5° outside its window moves it 1°, or 1.5° when
          more than 3° outside; without a measurement, your own &ldquo;too high&rdquo; or &ldquo;too low&rdquo; moves it 1°. A
          measured descent outside its window moves it 0.5°, only when spin and launch moved it less than 0.5°. Playing
          conditions move it at most 0.4°, only at 90 mph and up, only without a measured descent, and only when nothing above
          moved it 1° or more. The corrections add together, the result stays between {LOFT_MIN}° and {LOFT_MAX}°, and it is
          matched to the nearest loft each head is sold in.
        </p>
        <Long file={ENGINE} name="calculateOptimalLoft" label="Show calculateOptimalLoft()" />
      </section>

      <section className="fit-step" id="heads">
        <h2>The heads</h2>
        <p>
          Every driver is scored on what your numbers call for: its design family against your tempo and spin, forgiveness for
          your handicap, draw or fade bias when you want your shape straightened, and the speed range it is built for. A
          connected account from The Grint can add or take at most {GRINT_CAP} points, and the ratings of golfers with numbers
          like yours at most {CROWD_PRIOR_BOUND}. Points are whole numbers, so ties are common.
        </p>
        <Long file={ENGINE} name="scoreHeads" label="Show scoreHeads()" />
      </section>

      <section className="fit-step" id="shaft">
        <h2>The shaft</h2>
        <p>
          Club speed sets the flex and the weight window, on one set of bands. The bands are our own, set where most published
          flex and weight charts change; flex is not standardised across makers, so they are a starting point. Near a band
          edge your transition moves the flex: aggressive within 3 mph below the next band goes up one, smooth within 3 mph
          above its own floor goes down one. A transition also moves the weight window 5 g either way. The 3 mph and 5 g are our
          own rules.
        </p>
        <SpecTable
          label="Flex and shaft weight window by club speed"
          head={['Club speed', 'Flex', 'Weight window']}
          rows={([['under 70 mph', 65], ['70–84', 78], ['85–94', 90], ['95–104', 100], ['105+', 110]] as [string, number][]).map(
            ([l, mph]) => {
              const w = targetWeightWindow(mph, 'moderate');
              return [l, speedToFlex(mph), `${w.lo}–${w.hi} g`];
            }
          )}
        />
        <p>
          Each shaft is then scored on its flex (yours, or one step either side for less), weight, the speed and tempo its maker
          built it for, torque, and how it flies against what your numbers need. Spin decides that need first, then launch,
          then descent or playing conditions; how the shaft flies is its maker&rsquo;s launch and spin rating, or its tip
          stiffness when it has no rating.
        </p>
        <Code file={ENGINE} names={['speedToFlex', 'getEffectiveFlex', 'targetWeightWindow']} />
        <Long file={SHAFTS} name="scoreShaftCandidate" label="Show scoreShaftCandidate()" />
      </section>

      <section className="fit-step" id="ties">
        <h2>Ties</h2>
        <p>
          Picks that score the same share a place (3=). Within a tie the order is a shuffle seeded from your numbers, so the
          same golfer always gets the same order and no brand gains from where it sits in a file.
        </p>
        <Code file="lib/ties.ts" names={['sortByScoreNeutral', 'competitionRanks']} />
      </section>

      <section className="fit-step" id="open">
        <h2>What&rsquo;s open</h2>
        <ul className="fit-reasons">
          <li>
            <b>Code.</b> The engine and this site are licensed AGPL-3.0: read it, check that no brand pays for placement, run
            your own copy.{' '}
            {FEATURES.publicRepo ? <a href={REPO_URL}>Source code</a> : 'The repository is being prepared for its public release.'}
          </li>
          <li>
            <b>Data.</b> The <a href={`${REPO_URL}/tree/main/src/lib`}>equipment catalogs</a> (driver heads, shafts, stock shafts,
            fairway woods and hybrids, balls) and the{' '}
            <a href={`${REPO_URL}/tree/main/data/shaft-performance`}>measured shaft-performance data</a> are licensed CC BY-SA
            4.0. Use them: credit &ldquo;fit.golf equipment data, CC BY-SA 4.0&rdquo; and share alike. The shaft-performance
            data is not used for recommendations. Product photos belong to their makers and are not included.
          </li>
          <li>
            <b>Fixes.</b> Found a wrong spec or a bug? <a href={`${REPO_URL}/issues`}>Open an issue</a> or{' '}
            <a href={`${REPO_URL}/blob/main/CONTRIBUTING.md`}>send a pull request</a> on GitHub. Say where each number comes
            from.
          </li>
          <li>
            <b>Learning.</b> Launch-monitor sessions you import and agree to share are stored without your name, email, account
            or IP address. When an import compares two or more clubs, the best session shifts the windows a little, weighted by
            how many fittings back the shift. The pooled records stay private; that is the trade that keeps the tool free. Details are in the{' '}
            <a href="/privacy">Privacy Policy</a>.
          </li>
        </ul>
      </section>
    </main>
  );
}
