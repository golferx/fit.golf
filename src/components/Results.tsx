'use client';
import { useEffect, useState } from 'react';
import { trackScrollDepth, track } from '@/lib/analytics';
import { Answer, AnswerCell, Disclosure } from '@/components/blocks/Answer';
import { RankTable, type RankRow } from '@/components/blocks/Tables';
import ShareModal from './ShareModal';
import RatingPrompt from './RatingPrompt';
import { getShopLinks } from '@/lib/affiliateLinks';
import {
  getLaunchTargets,
  getSpinTargets,
  getDescentTargets,
  apexCheck,
  deriveTempo,
  resolveAttackAngle,
  targetWeightWindow,
} from '@/lib/fittingEngine';
import { whatWouldChange } from '@/lib/whatWouldChange';
import { getCohortKey } from '@/lib/crowd';
import type { SwingProfile, Recommendation, Rationale, ShaftEntry, GolfBallEntry, HeadEntry } from '@/lib/types';

interface Props {
  profile: SwingProfile;
  recommendation: Recommendation;
  rationale: Rationale | null;
  sessionId?: string;
  onReset: () => void;
}

const FLEX_WORD: Record<string, string> = { L: 'Ladies', A: 'Senior', R: 'Regular', S: 'Stiff', X: 'X-Stiff', TX: 'Tour X-Stiff' };
const COUNT = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const rpm = (n: number) => n.toLocaleString('en-US');
/** A signed number with a true minus sign: −1.4, +2. */
const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : n > 0 ? `+${n}` : '0');
const minus = (n: number) => (n < 0 ? `−${Math.abs(n)}` : String(n));

/** A product's 2nd Swing link, tracked as before. Null when 2nd Swing has no
 *  page for exactly this product (some shafts): no link beats a generic one.
 *  A shaft no longer made links to used copies only. */
function shopLink(
  product: { brand: string; model: string; line?: string; status?: string; affiliateLinks?: HeadEntry['affiliateLinks'] },
  type: 'head' | 'shaft' | 'ball',
  id: string,
  rank: number,
  rankLabel: string
) {
  const link = getShopLinks(
    {
      brand: product.brand,
      model: product.model,
      type,
      affiliateLinks: product.affiliateLinks,
      line: product.line,
      usedOnly: product.status === 'discontinued',
    },
    undefined,
    { productType: type, productId: id, rank, rankLabel }
  )[0];
  if (!link) return null;
  const onClick = () =>
    track('shop_link_clicked', { product_type: type, product_id: id, rank, retailer: link.retailerName, placement: 'result' });
  return { url: link.url, retailer: link.retailerName, onClick };
}

function ShopA({ shop, label }: { shop: ReturnType<typeof shopLink>; label: string }) {
  if (!shop) return <>—</>;
  return (
    <a href={shop.url} target="_blank" rel="noopener noreferrer sponsored" onClick={shop.onClick}>
      {label}
    </a>
  );
}

/** Where a measured number sits against its window, in words. */
function against(v: number, lo: number, hi: number, unit: string, fmt: (n: number) => string = String, words = ['above', 'below']) {
  if (v > hi) return <>is <b>{fmt(+(v - hi).toFixed(1))}{unit} {words[0]}</b> it</>;
  if (v < lo) return <>is <b>{fmt(+(lo - v).toFixed(1))}{unit} {words[1]}</b> it</>;
  return <>is inside the window</>;
}

export default function Results({ profile, recommendation: rec, rationale, sessionId, onReset }: Props) {
  const [allHeads, setAllHeads] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  useEffect(() => trackScrollDepth('results'), []);

  const speed = profile.clubSpeedMph;
  // The windows follow ball speed and attack angle; use the attack angle the
  // engine fitted with (older saved results re-resolve it from the profile).
  const aoaDeg = rec.aoa?.degUsed ?? resolveAttackAngle(profile).deg;
  const launchT = getLaunchTargets(speed, aoaDeg, 0, profile.ballSpeedMph);
  const spinT = getSpinTargets(aoaDeg);
  const descentT = getDescentTargets(speed, profile.conditions);
  const tempo = deriveTempo(profile);
  const win = rec.speedGuide ? { lo: rec.speedGuide.weightMin, hi: rec.speedGuide.weightMax } : targetWeightWindow(speed, tempo);
  const flexWord = FLEX_WORD[rec.speedGuide?.flex ?? ''] ?? rec.speedGuide?.flex ?? '';

  // Heads
  const ranking = rec.headRanking ?? [];
  const field = ranking.length;
  const topWithStock = rec.topHeadsWithStock[0];
  const topHead = topWithStock?.head;
  const topRow = ranking.find((r) => r.id === topHead?.id);
  const headShop = topHead ? shopLink(topHead, 'head', topHead.id, 1, 'primary') : null;
  const shownHeads = allHeads ? ranking : ranking.slice(0, 6);
  const tieGroup = (() => {
    const p = shownHeads.find((r) => r.place.endsWith('='))?.place;
    if (!p) return null;
    const members = ranking.filter((r) => r.place === p);
    return { place: parseInt(p, 10), count: members.length, score: members[0].score };
  })();
  const current = ranking.find((r) => r.id === profile.currentDriverId);

  // Shafts
  const shafts = rec.topShafts;
  const topShaft = shafts[0];
  const shaftPlace = rec.shaftPlaces?.[0] ?? '1';
  const shaftPoints = topShaft ? rec.shaftPoints?.[topShaft.id] : undefined;
  const shaftTied = topShaft ? rec.shaftTies?.[topShaft.id] ?? [] : [];
  const shaftShop = topShaft ? shopLink(topShaft, 'shaft', topShaft.id, 1, 'aftermarket') : null;
  const discontinued = (s: ShaftEntry) => s.status === 'discontinued';

  // Balls
  const balls: GolfBallEntry[] = [...(rec.tourBalls ?? []), ...(rec.premiumBalls ?? [])];

  const spinMeasured = !!profile.backspinRpm;
  const launchMeasured = !!profile.launchAngleDeg;
  const changes = whatWouldChange(profile, rec);
  const cohortKey = getCohortKey(profile);

  return (
    <main className="fit-main fit-main-result">
      <h1 className="fit-title">Worked solution</h1>
      <p className="fit-meta">
        {profile.source === 'pdf' ? 'From your launch-monitor numbers.' : 'From your numbers and answers; estimates are marked below.'}
      </p>

      <Answer>
        {topHead && (
          <AnswerCell
            label="Head"
            value={`${topHead.brand} ${topHead.model}${topRow?.loft ? `, ${topRow.loft}°` : ''}`}
            meta={topRow ? `${topRow.score} points · ${topRow.place} of ${field}` : undefined}
          />
        )}
        {topShaft && (
          <AnswerCell
            label="Shaft"
            value={
              shaftTied.length > 0
                ? `${COUNT[shaftTied.length + 1] ?? shaftTied.length + 1} tie for ${shaftPlace === '1=' ? 'first' : ordinal(parseInt(shaftPlace, 10))}, ${flexWord}`
                : `${topShaft.brand} ${topShaft.model}, ${topShaft.weightG} g, ${flexWord}`
            }
            list={shaftTied.length > 0 ? [`${topShaft.brand} ${topShaft.model}`, ...shaftTied].join(' · ') : undefined}
            meta={
              <>
                {shaftPoints !== undefined && `${shaftPoints} points · ${shaftPlace} of ${rec.shaftField ?? '—'} aftermarket weights · `}
                {topWithStock?.stockShaft
                  ? `stock shaft in this head: ${topWithStock.stockShaft.model}${topWithStock.stockShaft.madeBy ? ` (made by ${topWithStock.stockShaft.madeBy.replace(/\s*\(.*\)$/, '')})` : ''}, ${topWithStock.stockFlex}`
                  : 'no stock shaft for this head fits your numbers'}
              </>
            }
          />
        )}
        {(headShop || shaftShop) && (
          <Disclosure>
            {headShop && <ShopA shop={headShop} label={`View the head at ${headShop.retailer}`} />}
            {headShop && shaftShop && ' · '}
            {shaftShop && topShaft && (
              <ShopA shop={shaftShop} label={discontinued(topShaft) ? `Used ones at ${shaftShop.retailer} →` : `View the shaft at ${shaftShop.retailer}`} />
            )}
          </Disclosure>
        )}
      </Answer>

      {rationale && (
        <section className="fit-step">
          <h2>In plain words</h2>
          {rationale.playerSummary && <p>{rationale.playerSummary}</p>}
          {rationale.heads?.[0]?.whyHead && <p>{rationale.heads[0].whyHead}</p>}
          {rationale.shafts?.[0]?.whyShaft && <p>{rationale.shafts[0].whyShaft}</p>}
          <p className="fit-meta">Written by Claude from the numbers on this page. The steps below are the engine&rsquo;s own working.</p>
        </section>
      )}

      <section className="fit-step">
        <h2>Step 1. Window</h2>
        <p>
          Club speed {profile.speedDerived ? 'of about ' : ''}{speed} mph
          {profile.ballSpeedMph ? `, ball speed ${Math.round(profile.ballSpeedMph)} mph` : ''} and a {signed(aoaDeg)}° attack angle
          {rec.aoa?.source === 'assumed' || !rec.aoa ? ' (assumed)' : ''} set the window: launch{' '}
          <b>{launchT.lo}–{launchT.hi}°</b>, spin <b>{rpm(spinT.lo)}–{rpm(spinT.hi)} rpm</b>, descent <b>{descentT.lo}–{descentT.hi}°</b>.{' '}
          {launchMeasured ? <>Launch {profile.launchAngleDeg}° {against(profile.launchAngleDeg!, launchT.lo, launchT.hi, '°')}. </> : null}
          {spinMeasured ? (
            <>Spin {rpm(profile.backspinRpm!)} rpm {against(profile.backspinRpm!, spinT.lo, spinT.hi, ' rpm', rpm)}. </>
          ) : (
            <>Spin wasn&rsquo;t measured; from your answers it reads as {rec.spinCat === 'ok' ? 'about right' : rec.spinCat}. </>
          )}
          {profile.landingAngleDeg ? (
            <>
              Descent {profile.landingAngleDeg}° {against(profile.landingAngleDeg, descentT.lo, descentT.hi, '°', String, ['steeper than', 'flatter than'])}
              {rec.spinCat !== 'ok' && (profile.landingAngleDeg > descentT.hi || profile.landingAngleDeg < descentT.lo)
                ? ', but spin is the bigger miss, so spin decides first'
                : ''}
              .{' '}
            </>
          ) : null}
          {profile.apexHeightFt ? (() => {
            const a = apexCheck(profile.apexHeightFt!, speed);
            return <>Apex {Math.round(profile.apexHeightFt!)} ft is {a.status === 'ok' ? 'inside' : a.status === 'high' ? 'above' : 'below'} the {a.lo}–{a.hi} ft range for your speed (a check, not scored).</>;
          })() : null}
          {profile.speedDerived ? ' Club speed is estimated from your driving distance.' : ''}
        </p>
        <p className="fit-step-refs">
          <a className="fit-ref" href="/method#window">getLaunchTargets() · getSpinTargets() · getDescentTargets()</a>
        </p>
      </section>

      <section className="fit-step">
        <h2>Step 2. Loft</h2>
        <p>
          For your speed, attack angle ({rec.aoa ? `${signed(rec.aoa.degUsed)}°, ${rec.aoa.source === 'measured' ? 'measured' : rec.aoa.source === 'described' ? 'from your answer' : 'assumed: the typical delivery for your speed'}` : 'assumed'})
          {' '}and spin, the loft surface returns <b>{rec.baseLoft}°</b>.
          {topHead && topRow?.loft ? <> The nearest loft in the {topHead.brand} {topHead.model} is <b>{topRow.loft}°</b></> : null}
          {profile.currentLoftDeg
            ? topRow?.loft === profile.currentLoftDeg
              ? ', the same as your current driver.'
              : `; your current driver is ${profile.currentLoftDeg}°.`
            : '.'}
        </p>
        <p className="fit-step-refs"><a className="fit-ref" href="/method#loft">calculateOptimalLoft()</a></p>
      </section>

      <section className="fit-step">
        <h2>Step 3. Heads</h2>
        <p>
          {rec.spinCat === 'high'
            ? 'With spin above the window, heads built for lower spin score highest.'
            : rec.spinCat === 'low'
              ? 'With spin below the window, heads that add spin score highest.'
              : 'Every driver is scored on what your numbers call for.'}
          {rec.needsDraw ? ' Your slice gives draw-biased heads extra points.' : ''}{' '}
          {allHeads ? `All ${field}:` : `Top six of ${field}:`}
        </p>
        <RankTable
          label="Head ranking"
          columns={[
            { key: 'place', label: 'Place', num: true },
            { key: 'name', label: 'Head' },
            { key: 'loft', label: 'Loft', num: true },
            { key: 'points', label: 'Points', num: true, right: true },
          ]}
          rows={shownHeads.map((r): RankRow => ({
            _key: r.id,
            _you: r.id === profile.currentDriverId,
            place: r.place,
            name: r.id === profile.currentDriverId ? `${r.name} (yours)` : r.name,
            loft: r.loft ? `${r.loft}°` : '—',
            points: minus(r.score),
          }))}
        />
        <p className="fit-meta">
          {tieGroup && `${COUNT[tieGroup.count] ?? tieGroup.count} heads tie at ${tieGroup.score} points and share ${ordinal(tieGroup.place)}. Within a tie the order is a shuffle seeded from your numbers, not brand or catalog position. `}
          {current && !allHeads && ranking.indexOf(current) >= 6 && `Your current driver places ${current.place} with ${minus(current.score)} points. `}
          {allHeads && 'Negative points mean the head’s design pushes the wrong way for these numbers. '}
          <button type="button" className="fit-link" onClick={() => setAllHeads((v) => !v)}>
            {allHeads ? 'Top six' : `All ${field}`}
          </button>
          {' · '}<a className="fit-ref" href="/method#heads">scoreHeads()</a>
        </p>
        <h2 className="fit-subheading">Stock shafts in the top picks</h2>
        <RankTable
          label="Stock shafts"
          columns={[
            { key: 'place', label: 'Place', num: true },
            { key: 'head', label: 'Head' },
            { key: 'stock', label: 'Stock shaft' },
            { key: 'flex', label: 'Flex', num: true },
            { key: 'shop', label: 'Shop' },
          ]}
          rows={rec.topHeadsWithStock.map((h, i): RankRow => {
            const r = ranking.find((x) => x.id === h.head.id);
            const s = shopLink(h.head, 'head', h.head.id, i + 1, i === 0 ? 'primary' : 'alternate');
            return {
              _key: h.head.id,
              place: r?.place ?? String(i + 1),
              head: `${h.head.brand} ${h.head.model}${r?.loft ? `, ${r.loft}°` : ''}`,
              stock: h.stockShaft ? h.stockShaft.model : 'none fits your numbers',
              flex: h.stockShaft ? h.stockFlex : '—',
              shop: <ShopA shop={s} label={s?.retailer ?? ''} />,
            };
          })}
        />
        <p className="fit-meta">We earn a commission on purchases; it does not affect the order.</p>
      </section>

      <section className="fit-step">
        <h2>Step 4. Shaft</h2>
        <p>
          Weight window <b>{win.lo}–{win.hi} g</b> ({speed} mph, {tempo} transition) and <b>{flexWord}</b>.{' '}
          {rec.spinCat === 'high'
            ? 'Spin is high, so firmer-tip, low-spin profiles rank first.'
            : rec.spinCat === 'low'
              ? 'Spin is low, so softer-tip profiles that add spin rank first.'
              : 'Spin is in its window, so tip stiffness is neutral unless your launch or descent says otherwise.'}
        </p>
        <RankTable
          label="Shaft picks"
          columns={[
            { key: 'place', label: 'Place', num: true },
            { key: 'name', label: 'Shaft' },
            { key: 'weight', label: 'Weight', num: true },
            { key: 'torque', label: 'Torque', num: true },
            { key: 'launch', label: 'Launch' },
            { key: 'spin', label: 'Spin' },
            { key: 'note', label: 'Note', note: true },
            { key: 'points', label: 'Points', num: true },
            { key: 'shop', label: 'Shop' },
          ]}
          rows={shafts.map((s, i): RankRow => {
            const shop = shopLink(s, 'shaft', s.id, i + 1, 'aftermarket');
            return {
              _key: s.id,
              place: rec.shaftPlaces?.[i] ?? String(i + 1),
              name: `${s.brand} ${s.model}`,
              weight: `${s.weightG} g`,
              torque: s.torque !== undefined ? `${s.torque}°` : '—',
              launch: s.launchChar ?? '—',
              spin: s.spinChar ?? '—',
              note: discontinued(s) ? 'no longer made new' : '',
              points: rec.shaftPoints?.[s.id] ?? '—',
              shop: <ShopA shop={shop} label={discontinued(s) ? 'Used' : shop?.retailer ?? ''} />,
            };
          })}
        />
        <p className="fit-meta">
          Places are among {rec.shaftField ?? 'all'} aftermarket weights; torque in degrees, from the makers&rsquo; published specs. We earn a
          commission on purchases; it does not affect the order. Shafts sold only as stock are paired with each head above; the{' '}
          <a href="/shafts">shaft tool</a> ranks every shaft, stock included.
        </p>
        {topShaft && (rec.shaftReasons?.[topShaft.id]?.length ?? 0) > 0 && (
          <>
            <h2 className="fit-subheading">Rules the top pick met</h2>
            <ul className="fit-reasons">
              {rec.shaftReasons![topShaft.id].map((r) => <li key={r}>{r}.</li>)}
            </ul>
          </>
        )}
      </section>

      {balls.length > 0 && (
        <section className="fit-step">
          <h2>Ball</h2>
          <p>The two tour balls and the premium ball that score highest for your speed and spin.</p>
          <RankTable
            label="Ball picks"
            columns={[
              { key: 'name', label: 'Ball' },
              { key: 'tier', label: 'Tier' },
              { key: 'comp', label: 'Compression' },
              { key: 'points', label: 'Points', num: true },
              { key: 'shop', label: 'Shop' },
            ]}
            rows={balls.map((b, i): RankRow => {
              const shop = shopLink(b, 'ball', b.id, i + 1, b.tier);
              return {
                _key: b.id,
                name: `${b.brand} ${b.model}`,
                tier: b.tier === 'tour' ? 'tour' : 'premium',
                comp: b.compressionPublished ? `${b.compressionPublished} (published)` : b.compressionBand,
                points: rec.ballPoints?.[b.id] ?? '—',
                shop: <ShopA shop={shop} label={shop?.retailer ?? ''} />,
              };
            })}
          />
          <p className="fit-meta">We earn a commission on purchases; it does not affect the order.</p>
        </section>
      )}

      <section className="fit-step">
        <h2>What would change the answer</h2>
        <ul className="fit-reasons">
          {changes.map((c) => <li key={c}>{c}</li>)}
        </ul>
      </section>

      {(rec.dataAsks?.length ?? 0) > 0 && (
        <section className="fit-step">
          <h2>What would sharpen this fit</h2>
          <ul className="fit-reasons">
            {rec.dataAsks!.includes('attack-angle') && (
              <li>A measured attack angle. The loft uses {rec.aoa?.source === 'described' ? 'the angle you described' : 'an assumed angle'}; a launch-monitor number can move it by up to about 1.5°.</li>
            )}
            {rec.dataAsks!.includes('spin-rate') && <li>A measured spin rate. Spin decides heads and shafts; yours comes from your answers.</li>}
          </ul>
        </section>
      )}

      <div className="fit-section">
        <RatingPrompt sessionId={sessionId} headId={topHead?.id ?? 'unknown'} cohortKey={cohortKey} />
        <div className="fit-row">
          <button type="button" className="fit-button" onClick={() => setShareOpen(true)}>Email this result</button>
          <button type="button" className="fit-button" onClick={onReset}>Fit again</button>
        </div>
      </div>

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        profile={profile}
        recommendation={rec}
        rationale={rationale}
        sessionId={sessionId}
      />
    </main>
  );
}
