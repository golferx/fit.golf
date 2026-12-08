import { REPO_URL } from '@/lib/siteMeta';

interface Props {
  heads: number;
  weights: number;
  lines: number;
}

/** The home page: what the site does, its three fits, the method and the
 *  rules it keeps. Server-rendered; the buttons are plain links. */
export default function HomeIntro({ heads, weights, lines }: Props) {
  return (
    <main className="fit-main">
      <h1 className="fit-display">Driver and shaft fitting you can check.</h1>
      <p className="fit-lede">
        Enter your launch-monitor numbers. The engine finds the launch, spin and descent window for
        your speed and attack angle, scores {heads} drivers and {weights} shaft weights against it, and shows each step
        with the code that produced it.
      </p>
      <div className="fit-entry">
        <a className="fit-button fit-button-primary" href="/?mode=driver">Fit driver + shaft</a>
        <a className="fit-button" href="/shafts">Fit a shaft for the head you play</a>
        <a className="fit-button" href="/?mode=bag">Fit the top of your bag</a>
      </div>
      <p className="fit-meta">Free. No account. Top of bag covers fairway woods, hybrids and long irons.</p>

      <h2 className="fit-heading">Shafts</h2>
      <p className="fit-text">
        {weights} weights from {lines} shaft lines, stock and aftermarket. Each one is matched on weight,
        flex, torque and bend profile against your speed, tempo and spin, and every pick lists the
        rules it met. Shafts no longer made still rank, tagged, with a link to used ones with our affiliates.{' '}
        <a href="/method#shaft">How the weight window is set</a>
      </p>

      <h2 className="fit-heading">The method</h2>
      <ol className="fit-reasons">
        <li><b>Window.</b> The launch, spin and descent targets for your speed and attack angle.</li>
        <li><b>Loft.</b> The loft that fits your speed, attack angle and spin.</li>
        <li><b>Heads.</b> All {heads} drivers scored on what your numbers call for.</li>
        <li><b>Shaft.</b> Weight window and flex from speed and tempo; launch and spin profile from your spin, launch and descent.</li>
      </ol>
      <p className="fit-meta"><a href="/method">The method, with the code</a></p>

      <h2 className="fit-heading">Rules the engine follows</h2>
      <ul className="fit-reasons">
        <li>Ranking is agnostic to brand, price and influence.</li>
        <li>Ties are shown as ties (3=). Within a tie the order is a shuffle seeded from your numbers, never brand or catalog position.</li>
        <li>No predicted yardage gains. You get the window, the scores and the reasons.</li>
        <li>
          Every rule on this site is in the code, public on <a href={REPO_URL}>GitHub</a> under AGPL-3.0. The equipment data is
          CC BY-SA 4.0.
        </li>
      </ul>
      <p className="fit-text">
        This site is provided open-sourced and completely free to use. If you like any of our
        recommendations, or just love what we&apos;re doing, please use our affiliate links so we can
        continue this free project and expand on it.
      </p>
    </main>
  );
}
