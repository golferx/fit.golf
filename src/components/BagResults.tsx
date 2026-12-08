'use client';

import { Fragment, useState, type FormEvent, type ReactNode } from 'react';
import { track } from '@/lib/analytics';
import { FEATURES } from '@/lib/features';
import { REPO_URL } from '@/lib/siteMeta';
import { competitionRanks } from '@/lib/ties';
import { GAP_BANDS, type GapPosition, type KnownCarries } from '@/lib/bagGapping';
import { Answer, AnswerCell, Disclosure } from '@/components/blocks/Answer';
import { RankTable, SpecTable, type RankColumn, type RankRow } from '@/components/blocks/Tables';
import BagCompare from './BagCompare';
import type { SwingProfile } from '@/lib/types';
import type { ClubPick, LongIronSlotType, SecondarySlotType } from '@/lib/bagFitter';
import type { BagFitResult, BagFitResponse, BagLadderRung } from '@/app/api/bag-fit/route';

/**
 * The top-of-bag result as a worked solution: the answer box (one cell per
 * slot the engine filled), then the steps with the engine's own numbers,
 * reasons and points, then what would change the answer.
 *
 * Pure renderer: everything comes from POST /api/bag-fit. Places are
 * competition ranks over the engine's points for the picks it returned; no
 * number here is made up on the client.
 */

interface Props {
  /** The player's current top-of-bag gear, if they entered any. Comparison
   *  only; it never changed the picks. */
  current?: SwingProfile['currentTopOfBag'];
  response: BagFitResponse;
  /** Anonymous bag session id, sent with the emailed copy so its shop links
   *  attribute the same way as the page's. */
  sessionId?: string;
  onReset: () => void;
  /** Re-run the fit with updated player-reported carries (the parent holds
   *  the profile). */
  onRefit?: (knownCarries: KnownCarries | undefined) => Promise<void>;
}

type Affiliates = BagFitResponse['affiliates'];

const BAG_FITTER = 'src/lib/bagFitter.ts';
const BAG_GAPPING = 'src/lib/bagGapping.ts';

export default function BagResults({ current, response, sessionId, onReset, onRefit }: Props) {
  const { result, affiliates } = response;
  const { profileSummary, topSlot, secondary, longIron, ladder } = result;

  const topName = topSlotName(topSlot.decision);
  const topLoft = topSlot.primaryPicks[0] ? pickLoft(topSlot.primaryPicks[0]) : topSlot.decision.targetLoftPrimary;
  const ironLabel = longIron.decision.ironLabel;
  const longName = longIronTypeLabel(longIron.decision.type, longIron.decision.woodName);

  // The answer's picks that have a shop link, for the commission line in the
  // answer box. rank is the pick's position in its slot, as tracked before.
  const answerLinks = [topSlot.primaryPicks, ...secondary.slots.map((s) => s.picks), longIron.picks]
    .flatMap((picks) => firstPlace(picks).map((pick) => ({ pick, rank: picks.indexOf(pick) + 1 })))
    .filter(({ pick }, i, all) => affiliates?.[pick.club.id] && all.findIndex((x) => x.pick.club.id === pick.club.id) === i);

  return (
    <main className="fit-main fit-main-result">
      <h1 className="fit-title">Top-of-bag fit</h1>
      <p className="fit-text">{profileLine(profileSummary)}</p>

      <Answer>
        {slotCell('Below the driver', topName, topSlot.primaryPicks, topSlot.decision.targetLoftPrimary)}
        {secondary.numSlots === 0 ? (
          <AnswerCell
            label="Next club down"
            value="None"
            meta={`${secondary.carrySpan} yds from the ${topName.toLowerCase()} to your ${secondary.longestIron.label}, so no club between them`}
          />
        ) : (
          secondary.slots.map((s) => (
            <Fragment key={s.decision.position}>
              {slotCell(
                secondary.slots.length > 1 ? `Next club down, ${s.decision.position}` : 'Next club down',
                capitalize(fillerName(s.decision.type, s.decision.targetLoft)),
                s.picks,
                s.decision.targetLoft
              )}
            </Fragment>
          ))
        )}
        {longIron.decision.type === 'long-iron' ? (
          <AnswerCell
            label={`${ironLabel} slot`}
            value={`Long iron, the ${ironLabel} from your iron set`}
            meta={`${longIron.decision.targetLoft}° · fit.golf does not rank iron sets`}
          />
        ) : (
          slotCell(`${ironLabel} slot`, longName, longIron.picks, longIron.decision.targetLoft)
        )}
        {answerLinks.length > 0 && (
          <Disclosure>
            Shop with our affiliates:{' '}
            {answerLinks.map(({ pick, rank }, i) => (
              <span key={pick.club.id}>
                {i > 0 ? (i === answerLinks.length - 1 ? ' and ' : ', ') : ''}
                <ShopLink pick={pick} rank={rank} affiliates={affiliates}>
                  {pick.club.brand} {pick.club.model}
                </ShopLink>
              </span>
            ))}
          </Disclosure>
        )}
      </Answer>

      {ladder && ladder.length > 0 && (
        <GappingStep result={result} onRefit={onRefit} />
      )}

      {/* Step 2: the slot just below the driver */}
      <section className="fit-step">
        <h2>Step 2. Below the driver</h2>
        <p>{topSlot.decision.reason}</p>
        {topSlot.decision.aoa && (
          <p>
            The speed a 3-wood or a mini-driver needs moves with attack angle. This fit used{' '}
            <b>{signed(topSlot.decision.aoa.degUsed)}°</b>, {aoaSourceLabel(topSlot.decision.aoa.source)}.
          </p>
        )}
        <p>{topSlot.decision.gappingNote}</p>
        <PickTable
          intro={`Every ${topSlot.decision.primary === 'mini-driver' ? 'mini-driver' : 'fairway wood'} in the catalog that can be set within 0.75° of ${topSlot.decision.targetLoftPrimary}° is scored; the top ${topSlot.primaryPicks.length} are shown, one per brand where the catalog allows.`}
          empty={`No ${topSlot.decision.primary === 'mini-driver' ? 'mini-driver' : 'fairway wood'} in the catalog can be set to ${topSlot.decision.targetLoftPrimary}°.`}
          picks={topSlot.primaryPicks}
          affiliates={affiliates}
          label="Below the driver"
          pointsNote
        />
        {topSlot.alternativePicks.length > 0 && (
          <PickTable
            intro={`The alternative is a ${topSlot.decision.alternative === 'mini-driver' ? 'mini-driver' : 'fairway wood'} at ${topSlot.decision.targetLoftAlt}°:`}
            picks={topSlot.alternativePicks}
            affiliates={affiliates}
            label="Below the driver, alternative"
          />
        )}
        <CodeRefs file={BAG_FITTER} names={['decideTopSlot()', 'scoreClub()']} />
      </section>

      {/* Step 3: anything between the top slot and the irons */}
      <section className="fit-step">
        <h2>Step 3. Between the {topName.toLowerCase()} and the irons</h2>
        {secondary.numSlots === 0 ? (
          <p>
            From the {topName.toLowerCase()} at {secondary.topSlotCarry} yds to your {secondary.longestIron.label} at{' '}
            {secondary.longestIron.carry} yds is <b>{secondary.carrySpan} yds</b>, one step. The engine puts no club
            between them, which leaves a bag spot for another wedge or a spare club.
          </p>
        ) : (
          <>
            <p>
              From the {topName.toLowerCase()} at {secondary.topSlotCarry} yds to your {secondary.longestIron.label} at{' '}
              {secondary.longestIron.carry} yds is <b>{secondary.carrySpan} yds</b>. In a 14-club bag the other spots
              go to the driver, a putter, four wedges and your iron set, so the engine fits{' '}
              {secondary.numSlots === 1 ? 'one club' : `${secondary.numSlots} clubs`} here and spaces{' '}
              {secondary.numSlots === 1 ? 'it' : 'them'} evenly.
            </p>
            {secondary.slots.map((s) => (
              <div key={s.decision.position} className="fit-section">
                <p>
                  {capitalize(fillerName(s.decision.type, s.decision.targetLoft))} at{' '}
                  <b>{s.decision.targetLoft}°</b> for <b>{s.decision.targetCarry} yds</b>. {s.decision.reason}
                </p>
                <PickTable
                  intro={`Every ${s.decision.type === 'fairway-wood' ? 'fairway wood' : 'hybrid'} in the catalog that can be set within 0.75° of ${s.decision.targetLoft}° is scored; the top ${s.picks.length} are shown.`}
                  empty={`No ${s.decision.type === 'fairway-wood' ? 'fairway wood' : 'hybrid'} in the catalog can be set to ${s.decision.targetLoft}°.`}
                  picks={s.picks}
                  affiliates={affiliates}
                  label="Next club down"
                />
              </div>
            ))}
          </>
        )}

        {/* Two-filler trade-off: present when one filler leaves a wide gap.
            The standard layout stays the answer; this shows what trading
            the fourth wedge for a second club buys. */}
        {secondary.expandedOption && (
          <div className="fit-section fit-bag-option">
            <h3 className="fit-bag-step-sub">
              Two clubs instead of one: longest gap {secondary.expandedOption.maxGapStandard} to{' '}
              {secondary.expandedOption.maxGapExpanded} yds
            </h3>
            <p>{secondary.expandedOption.tradeoff}</p>
            {secondary.expandedOption.slots.map((s) => (
              <PickTable
                key={`exp-${s.decision.position}`}
                intro={`${capitalize(fillerName(s.decision.type, s.decision.targetLoft))} at ${s.decision.targetLoft}° for ${s.decision.targetCarry} yds:`}
                picks={s.picks}
                affiliates={affiliates}
                label={`Two-club option, club ${s.decision.position}`}
              />
            ))}
          </div>
        )}
        <CodeRefs file={BAG_FITTER} names={['decideSecondarySlots()', 'fitSecondarySlots()']} />
      </section>

      {/* Step 4: the longest-iron slot. Replaces the longest iron; it does
          not add a club. */}
      <section className="fit-step">
        <h2>Step 4. The {ironLabel} slot</h2>
        <p>
          Your longest iron is the {ironLabel} at {longIron.decision.targetLoft}°
          {profileSummary.knownCarries?.longestIron === ironLabel
            ? ', the iron you entered'
            : profileSummary.handicap !== 'unknown'
              ? `, from your handicap (${handicapLabel(profileSummary.handicap)})`
              : ''}
          . This slot keeps that loft and the engine decides what kind of club fills it.
        </p>
        <p>{longIron.decision.reason}</p>
        {longIron.decision.type === 'long-iron' ? (
          <p>Keep the {ironLabel} from your iron set. fit.golf does not rank iron sets.</p>
        ) : (
          <PickTable
            intro={`Every ${poolLabel(longIron.decision.type)} in the catalog that can be set within 0.75° of ${longIron.decision.targetLoft}° is scored; the top ${longIron.picks.length} are shown.`}
            empty={`No ${poolLabel(longIron.decision.type)} in the catalog can be set to ${longIron.decision.targetLoft}°.`}
            picks={longIron.picks}
            affiliates={affiliates}
            label={`${ironLabel} slot`}
          />
        )}
        {longIron.decision.alternativeType === 'long-iron' ? (
          <p>The alternative is the {ironLabel} from your iron set.</p>
        ) : (
          longIron.alternativePicks.length > 0 && (
            <PickTable
              intro={`The alternative is ${articleFor(longIronTypeLabel(longIron.decision.alternativeType, longIron.decision.woodName))} ${longIronTypeLabel(longIron.decision.alternativeType, longIron.decision.woodName).toLowerCase()} at ${longIron.decision.targetLoft}°:`}
              picks={longIron.alternativePicks}
              affiliates={affiliates}
              label={`${ironLabel} slot, alternative`}
            />
          )
        )}
        <CodeRefs file={BAG_FITTER} names={['decideLongIronSlot()', 'fitLongIronSlot()']} />
      </section>

      {current && <BagCompare current={current} result={result} />}

      {/* The AI explanation stays (owner decision), labelled for what it is. */}
      {response.rationale && (response.rationale.headline || response.rationale.body) && (
        <section className="fit-step">
          <h2>In plain words</h2>
          {response.rationale.headline && <p>{response.rationale.headline}</p>}
          {response.rationale.body && <p>{response.rationale.body}</p>}
          <p className="fit-meta">
            Written by Claude, an AI model, from the numbers above. It does not change the fit.
          </p>
        </section>
      )}

      <section className="fit-step fit-bag-rule">
        <h2>What would change the answer</h2>
        <ul className="fit-reasons">
          <li>
            How you use the club below the driver. A mini-driver comes in only for tee shots, and only with enough
            club speed. A 3-wood needs less club speed for tee-and-fairway use than for either one alone; under that
            speed the pick is a 4-wood.
          </li>
          <li>
            Attack angle. Hitting down lowers the 3-wood speed gates by 2.5 mph per degree, up to 7.5 mph. Hitting up
            raises them and lowers the mini-driver gate.
          </li>
          <li>
            Your own carries. Each estimate in Step 1 becomes your number, the span to your irons moves with it, and
            so does the loft of any club between.
          </li>
          <li>
            Your longest iron. Your handicap sets it unless you enter one. A longer iron raises the bottom of the span
            and changes the slot in Step 4; a shorter one lowers it.
          </li>
          <li>
            Handicap and what matters more in the {ironLabel} slot. Together they decide hybrid, utility iron, long
            iron or high-loft wood. Forgiveness turns a utility or long iron into a hybrid; control turns a hybrid or
            wood into a utility iron at 85 mph and above.
          </li>
          <li>
            A slice or a hook. For a slice, clubs with built-in draw bias gain 12 points, and 4 when a draw setting is
            available. For a hook, built-in draw bias loses 12.
          </li>
        </ul>
      </section>

      <ShareByEmail response={response} sessionId={sessionId} />

      <div className="fit-row">
        <button type="button" className="fit-button" onClick={onReset}>
          Fit again
        </button>
      </div>
    </main>
  );
}

// ─── Step 1: gapping ────────────────────────────────────────────────────────

/** Which tolerance band applies to the gap above a rung of this kind (the
 *  same positions /api/bag-fit judged the gaps with). */
function gapPositionFor(kind: BagLadderRung['kind']): GapPosition {
  if (kind === 'top-slot') return 'driver-to-top';
  if (kind === 'longest-iron') return 'into-irons';
  return 'mid-bag';
}

/** Loft of each rung, from the engine's slots (the ladder lists driver, top
 *  slot, the fillers in order, then the longest iron). */
function rungLofts(result: BagFitResult): (number | null)[] {
  const { topSlot, secondary } = result;
  const topPick = topSlot.primaryPicks[0];
  let filler = 0;
  return result.ladder.map((r) => {
    if (r.kind === 'driver') return null;
    if (r.kind === 'top-slot') return topPick ? pickLoft(topPick) : topSlot.decision.targetLoftPrimary;
    if (r.kind === 'filler') return secondary.slots[filler++]?.decision.targetLoft ?? null;
    return secondary.longestIron.loftDeg;
  });
}

/** "4-wood (16.5°)" → "4-wood": the loft has its own column. */
function rungName(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, '');
}

function GappingStep({
  result,
  onRefit,
}: {
  result: BagFitResult;
  onRefit?: (kc: KnownCarries | undefined) => Promise<void>;
}) {
  const { ladder, profileSummary, secondary } = result;
  const lofts = rungLofts(result);
  const driver = ladder[0];
  const reported = ladder.find((r) => r.kind === 'filler' && r.reportedCarry !== undefined)?.reportedCarry;
  const topRung = ladder.find((r) => r.kind === 'top-slot');
  const unplaced = topRung?.reportedCarry;

  const findings = ladder
    .map((rung, i) => ({ rung, above: ladder[i - 1] }))
    .filter(({ rung, above }) => above && rung.gapBelowPrev !== null && rung.gapVerdict && rung.gapVerdict !== 'good');

  const rows: ReactNode[][] = ladder.map((rung, i) => {
    const band = rung.gapBelowPrev === null ? null : GAP_BANDS[gapPositionFor(rung.kind)];
    const loft = lofts[i];
    const off = rung.gapVerdict !== undefined && rung.gapVerdict !== 'good';
    return [
      rungName(rung.label),
      loft === null ? '—' : `${loft}°`,
      `${rung.carry} yds`,
      rung.gapBelowPrev === null ? '—' : off ? <b>{rung.gapBelowPrev} yds</b> : `${rung.gapBelowPrev} yds`,
      band ? `${band.goodMin}–${band.goodMax} yds` : '—',
      rung.source === 'measured' ? 'yours' : rung.carryFrom ? `your ${rung.carryFrom.club}, converted` : 'estimate',
    ];
  });

  return (
    <section className="fit-step">
      <h2>Step 1. Gapping</h2>
      <p>
        Driver carry is <b>{profileSummary.driverCarry} yds</b>
        {driver?.source === 'measured'
          ? ', the number you entered'
          : profileSummary.distanceFrom === 'your-carries'
            ? ', estimated from the carries you entered for your other clubs'
            : `, estimated from ${profileSummary.clubSpeedMph} mph club speed`}
        . Each club below steps down from there to your {secondary.longestIron.label}, and each gap is checked
        against the band for its place in the bag.
      </p>
      <SpecTable
        head={['Club', 'Loft', 'Carry', 'Gap', 'Band', 'Carry from']}
        rows={rows}
        label="Gapping, driver to longest iron"
      />
      <p className="fit-meta">
        Band: the gap the engine accepts for that place in the bag, {GAP_BANDS['driver-to-top'].goodMin}–
        {GAP_BANDS['driver-to-top'].goodMax} yds below the driver, {GAP_BANDS['mid-bag'].goodMin}–
        {GAP_BANDS['mid-bag'].goodMax} yds mid-bag and {GAP_BANDS['into-irons'].goodMin}–
        {GAP_BANDS['into-irons'].goodMax} yds into the irons. An estimate comes from the engine&apos;s carry model at that loft,
        scaled to your distances; it is not a measurement. Yours is a carry you entered.
        {topRung?.carryFrom && (
          <>
            {' '}The {rungName(topRung.label).replace(/^./, (c) => c.toLowerCase())} is a different club from your{' '}
            {topRung.carryFrom.club} ({topRung.carryFrom.loftDeg}°), so your {topRung.carryFrom.carry} yds is converted to its
            loft along the carry model: {topRung.carry} yds.
          </>
        )}
        {unplaced !== undefined && (
          <>
            {' '}You entered {unplaced} yds for the club below your driver; add its type or loft so the engine can use it.
          </>
        )}
        {reported !== undefined && <> Your current mid wood or hybrid carries {reported} yds.</>}
      </p>
      {findings.length === 0 ? (
        <p>Every gap is inside the band for its place in the bag.</p>
      ) : (
        <ul className="fit-reasons">
          {findings.map(({ rung, above }) => (
            <li key={`${rung.kind}-${rung.label}`}>
              <GapFinding rung={rung} above={above} />
              {rung.gapNote ? <> {rung.gapNote}</> : null}
            </li>
          ))}
        </ul>
      )}
      <CodeRefs file={BAG_GAPPING} names={['assessGap()', 'estimateClubCarry()']} />
      {onRefit && <AdjustCarriesPanel initial={profileSummary.knownCarries} onRefit={onRefit} />}
    </section>
  );
}

/** One sentence for a gap outside its band, with how far, from the engine's
 *  verdict and the band numbers it used. */
function GapFinding({ rung, above }: { rung: BagLadderRung; above: BagLadderRung }) {
  const gap = rung.gapBelowPrev ?? 0;
  const band = GAP_BANDS[gapPositionFor(rung.kind)];
  const pair = `${rungName(above.label)} to ${rungName(rung.label).replace(/^./, (c) => c.toLowerCase())}`;
  const range = `${band.goodMin}–${band.goodMax} yd band`;
  switch (rung.gapVerdict) {
    case 'overlap':
      return rung.source === 'measured' || above.source === 'measured' ? (
        <>
          {pair} is <b>{gap} yds</b>, under the {band.overlapBelow} yd line where two clubs overlap.
        </>
      ) : (
        <>
          {pair} is {gap} yds on estimates alone. The engine calls an overlap only when one of the two carries is
          yours.
        </>
      );
    case 'tight':
      return (
        <>
          {pair} is <b>{gap} yds, {band.goodMin - gap} under</b> the {range}.
        </>
      );
    case 'warn':
      return (
        <>
          {pair} is <b>{gap} yds, {gap - band.goodMax} over</b> the {range}.
        </>
      );
    case 'wide':
      return (
        <>
          {pair} is <b>{gap} yds, {gap - band.goodMax} over</b> the {range} and past {band.wideAbove} yds, where the
          engine calls a gap wide.
        </>
      );
    default:
      return null;
  }
}

/** Re-fit with the player's own carries, on the results page where they can
 *  see which numbers are estimates. */
function AdjustCarriesPanel({
  initial,
  onRefit,
}: {
  initial?: KnownCarries;
  onRefit: (kc: KnownCarries | undefined) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [driverCarry, setDriverCarry] = useState(initial?.driverCarryYds?.toString() ?? '');
  const [topSlotCarry, setTopSlotCarry] = useState(initial?.topSlotCarryYds?.toString() ?? '');
  const [midCarry, setMidCarry] = useState(initial?.midCarryYds?.toString() ?? '');
  const [longestIron, setLongestIron] = useState<KnownCarries['longestIron'] | ''>(initial?.longestIron ?? '');
  const [longestIronCarry, setLongestIronCarry] = useState(initial?.longestIronCarryYds?.toString() ?? '');

  async function apply() {
    const num = (s: string): number | undefined => {
      const n = parseFloat(s);
      return Number.isFinite(n) && n >= 80 && n <= 360 ? Math.round(n) : undefined;
    };
    const kc: KnownCarries = {
      driverCarryYds: num(driverCarry),
      topSlotCarryYds: num(topSlotCarry),
      midCarryYds: num(midCarry),
      longestIron: longestIron || undefined,
      longestIronCarryYds: num(longestIronCarry),
    };
    const any = Object.values(kc).some((v) => v !== undefined);
    setBusy(true);
    setFailed(false);
    try {
      track('bag_carries_adjusted', {
        fields: Object.values(kc).filter((v) => v !== undefined).length,
      });
      await onRefit(any ? kc : undefined);
      setOpen(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const field = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="fit-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="number" inputMode="numeric" min={80} max={360} value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  return (
    <div className="fit-bag-adjust">
      <div className="fit-row">
        <button
          type="button"
          className="fit-button fit-button-small"
          aria-expanded={open}
          aria-controls="fit-bag-adjust-body"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Hide the carry fields' : 'Adjust your carries'}
        </button>
      </div>
      {open && (
        <div id="fit-bag-adjust-body" className="fit-bag-adjust-body">
          <p className="fit-meta">
            Enter what you carry, between 80 and 360 yds. Leave a field empty to keep the estimate.
          </p>
          <div className="fit-fields">
            {field('bag-adj-driver', 'Driver carry (yds)', driverCarry, setDriverCarry)}
            {field('bag-adj-top', 'Club below the driver (yds)', topSlotCarry, setTopSlotCarry)}
            {field('bag-adj-mid', 'Mid wood or hybrid (yds)', midCarry, setMidCarry)}
            <div className="fit-field">
              <label htmlFor="bag-adj-iron">Longest iron</label>
              <select
                id="bag-adj-iron"
                value={longestIron}
                onChange={(e) => setLongestIron(e.target.value as KnownCarries['longestIron'] | '')}
              >
                <option value="">From my handicap</option>
                <option value="3-iron">3-iron</option>
                <option value="4-iron">4-iron</option>
                <option value="5-iron">5-iron</option>
                <option value="6-iron">6-iron</option>
                <option value="7-iron">7-iron</option>
              </select>
            </div>
            {field('bag-adj-iron-carry', 'That iron’s carry (yds)', longestIronCarry, setLongestIronCarry)}
          </div>
          <div className="fit-row">
            <button type="button" className="fit-button fit-button-primary" disabled={busy} onClick={apply}>
              {busy ? 'Recalculating…' : 'Recalculate'}
            </button>
          </div>
          {failed && (
            <p className="fit-error" role="alert">
              The fit did not run again. Check the numbers and try once more.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Picks ──────────────────────────────────────────────────────────────────

/** Picks highest points first (ties keep the engine's order), with their
 *  competition places among the picks shown. */
function ranked(picks: ClubPick[]): { pick: ClubPick; place: string }[] {
  const sorted = [...picks].sort((a, b) => b.score - a.score);
  const places = competitionRanks(sorted.map((p) => p.score));
  return sorted.map((pick, i) => ({ pick, place: places[i] }));
}

/** The picks that share first place (one, unless there is a tie). */
function firstPlace(picks: ClubPick[]): ClubPick[] {
  const r = ranked(picks);
  return r.length ? r.filter((x) => x.place === r[0].place).map((x) => x.pick) : [];
}

/** One answer cell: the pick, its loft, and the engine's points and place.
 *  A tie for first is said as a tie; with no pick, the decision and loft. */
function slotCell(label: string, slotName: string, picks: ClubPick[], targetLoft: number) {
  if (picks.length === 0) {
    return (
      <AnswerCell
        label={label}
        value={`${slotName} at ${targetLoft}°`}
        meta="No club in the catalog can be set to this loft."
      />
    );
  }
  const r = ranked(picks);
  const first = r.filter((x) => x.place === r[0].place);
  const points = `${fmtPoints(r[0].pick.score)} points`;
  if (first.length > 1) {
    return (
      <AnswerCell
        label={label}
        value={`${slotName}: ${countWord(first.length).toLowerCase()} tie for first`}
        list={first.map((x) => `${x.pick.club.brand} ${x.pick.club.model} at ${pickLoft(x.pick)}°`).join(', ')}
        meta={`${points} · ${r[0].place} of ${picks.length} shown`}
      />
    );
  }
  const p = r[0].pick;
  return (
    <AnswerCell
      label={label}
      value={`${slotName}, ${p.club.brand} ${p.club.model} at ${pickLoft(p)}°`}
      meta={`${points} · 1 of ${picks.length} shown`}
    />
  );
}

const PICK_COLUMNS: RankColumn[] = [
  { key: 'place', label: 'Place', num: true },
  { key: 'club', label: 'Club' },
  { key: 'loft', label: 'Set to', num: true },
  { key: 'head', label: 'Head', num: true },
  { key: 'note', label: 'Note', note: true },
  { key: 'points', label: 'Points', num: true, right: true },
];

function PickTable({
  intro,
  empty,
  picks,
  affiliates,
  label,
  pointsNote,
}: {
  intro: string;
  empty?: string;
  picks: ClubPick[];
  affiliates: Affiliates;
  label: string;
  /** Say once what the points add up. */
  pointsNote?: boolean;
}) {
  if (picks.length === 0) return empty ? <p>{empty}</p> : null;
  const r = ranked(picks);
  const hasLink = picks.some((p) => affiliates?.[p.club.id]);
  const rows: RankRow[] = r.map(({ pick, place }) => ({
    _key: pick.club.id,
    place,
    club: (
      <>
        {pick.club.brand} {pick.club.model}
        {affiliates?.[pick.club.id] && (
          <span className="fit-bag-shop">
            <ShopLink pick={pick} rank={picks.indexOf(pick) + 1} affiliates={affiliates}>
              View at {affiliates[pick.club.id].merchant}
            </ShopLink>
          </span>
        )}
      </>
    ),
    loft: `${pickLoft(pick)}°`,
    head: pick.adjustment === 0 ? `${pick.stampedLoft}°` : `${pick.stampedLoft}° ${signed(pick.adjustment)}°`,
    note: `${familyTraitLabel(pick.club.family)}, launch ${pick.club.launchChar}, spin ${pick.club.spinChar}`,
    points: fmtPoints(pick.score),
  }));
  const negative = picks.some((p) => p.score < 0);

  return (
    <div className="fit-section">
      <p>{intro}</p>
      <RankTable columns={PICK_COLUMNS} rows={rows} label={label} />
      <p className="fit-meta">
        {tieSentences(r)}
        {pointsNote && (
          <>
            Points add up the club&apos;s speed range against your speed, forgiveness against your handicap, launch
            against your speed and draw bias against your miss, less one point per degree the hosel moves the loft.{' '}
          </>
        )}
        {negative && <>Points below zero mean the club lost more on those rules than it gained. </>}
        {hasLink && (
          <>Shop links go to our affiliates · we earn a commission on purchases; it does not affect the order.</>
        )}
      </p>
    </div>
  );
}

/** "Two tie at 18 points and share 1st." for each shared place. */
function tieSentences(r: { pick: ClubPick; place: string }[]): string {
  const shared = Array.from(new Set(r.map((x) => x.place).filter((p) => p.endsWith('='))));
  if (shared.length === 0) return '';
  const parts = shared.map((place) => {
    const group = r.filter((x) => x.place === place);
    return `${countWord(group.length)} tie at ${fmtPoints(group[0].pick.score)} points and share ${ordinal(parseInt(place, 10))}.`;
  });
  return `${parts.join(' ')} Within a tie the order is a shuffle seeded from your numbers, not brand or catalog position. `;
}

/** A tracked shop link; the URL is the one /api/bag-fit built. */
function ShopLink({
  pick,
  rank,
  affiliates,
  children,
}: {
  pick: ClubPick;
  /** Position in the slot's list as the engine returned it. */
  rank: number;
  affiliates: Affiliates;
  children: ReactNode;
}) {
  const aff = affiliates?.[pick.club.id];
  if (!aff) return <>{children}</>;
  return (
    <a
      href={aff.url}
      target="_blank"
      rel="noopener nofollow sponsored"
      onClick={() => {
        track('bag_shop_clicked', {
          product_id: pick.club.id,
          brand: pick.club.brand,
          rank,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('fitgolf:shop_clicked'));
        }
      }}
    >
      {children}
    </a>
  );
}

// ─── Email a copy ───────────────────────────────────────────────────────────

/** Sends the fit to an address through /api/bag-share, which rebuilds every
 *  pick and shop link from the catalog before mailing. */
function ShareByEmail({ response, sessionId }: { response: BagFitResponse; sessionId?: string }) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'ok' | 'error'>('idle');
  const [statusMsg, setStatusMsg] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
      setStatus('error');
      setStatusMsg('Enter an email address like name@example.com.');
      return;
    }
    setStatus('submitting');
    setStatusMsg('');
    try {
      const res = await fetch('/api/bag-share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients: trimmed,
          senderEmail: trimmed,
          senderNote: '',
          ccSelf: false,
          result: response.result,
          rationale: response.rationale,
          affiliates: response.affiliates,
          sessionId,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'The email did not send.');
      setStatus('ok');
      setStatusMsg(
        data.warning
          ? 'Email is not set up on this server, so nothing was sent.'
          : 'Sent. It can take a minute or two to arrive.'
      );
      track('bag_share_email_submitted', { ok: true });
    } catch (err) {
      setStatus('error');
      const msg = err instanceof Error ? err.message : 'The email did not send.';
      setStatusMsg(msg.slice(0, 120));
      track('bag_share_email_submitted', { ok: false });
    }
  }

  return (
    <section className="fit-step">
      <h2>Email this fit</h2>
      <p className="fit-meta">Sends the picks, the gapping and the shop links to the address you enter.</p>
      <form className="fit-bag-share" onSubmit={submit} noValidate>
        <div className="fit-field">
          <label htmlFor="bag-share-email">Email address</label>
          <input
            id="bag-share-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={status === 'submitting' || status === 'ok'}
            name="bag_share_email"
            data-track-form="bag-share"
          />
        </div>
        <button type="submit" className="fit-button" disabled={status === 'submitting' || status === 'ok'}>
          {status === 'submitting' ? 'Sending…' : 'Send'}
        </button>
      </form>
      {statusMsg && (
        <p className={status === 'error' ? 'fit-error' : 'fit-note'} role={status === 'error' ? 'alert' : 'status'}>
          {statusMsg}
        </p>
      )}
    </section>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function CodeRefs({ file, names }: { file: string; names: string[] }) {
  const href = FEATURES.publicRepo ? `${REPO_URL}/blob/main/${file}` : '/method#open';
  return (
    <p className="fit-step-refs">
      {names.map((n, i) => (
        <span key={n}>
          {i > 0 && ' · '}
          <a className="fit-ref" href={href}>
            {n}
          </a>
        </span>
      ))}
    </p>
  );
}

function pickLoft(p: ClubPick): number {
  return p.stampedLoft + p.adjustment;
}

/** Points as the engine scored them; negatives with a true minus sign. */
function fmtPoints(n: number): string {
  const r = Math.round(n * 100) / 100;
  return r < 0 ? `−${Math.abs(r)}` : String(r);
}

function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return '0';
}

const COUNT_WORDS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
function countWord(n: number): string {
  return COUNT_WORDS[n] ?? String(n);
}

function ordinal(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

function capitalize(s: string): string {
  return s.replace(/^./, (c) => c.toUpperCase());
}

function articleFor(word: string): string {
  return /^([aeio]|8|11|18)/i.test(word) ? 'an' : 'a';
}

function aoaSourceLabel(source: 'measured' | 'described' | 'assumed'): string {
  if (source === 'measured') return 'measured from your report';
  if (source === 'described') return 'from how you described your strike';
  return 'assumed for your speed and handicap, since none was given';
}

function profileLine(s: BagFitResult['profileSummary']): string {
  const hcp = s.handicap !== 'unknown' ? ` and a handicap of ${handicapLabel(s.handicap)}` : '';
  return `Fit for ${s.clubSpeedMph} mph club speed${hcp}, with the club below the driver used ${topSlotUseLabel(s.topSlotUse)}.`;
}

function handicapLabel(h: string): string {
  if (h === 'scratch_plus') return 'scratch or better';
  if (h === 'low_1to7') return '1–7';
  if (h === 'mid_8to14') return '8–14';
  if (h === 'highMid_15to20') return '15–20';
  if (h === 'high_21plus') return '21+';
  return h;
}

function topSlotUseLabel(use: BagFitResult['profileSummary']['topSlotUse']): string {
  if (use === 'tee') return 'off the tee only';
  if (use === 'deck') return 'off the fairway';
  return 'off the tee and the fairway';
}

function topSlotName(decision: { primary: 'mini-driver' | 'fairway-wood'; fwClass: '' | '3-wood' | '4-wood' }): string {
  if (decision.primary === 'mini-driver') return 'Mini-driver';
  if (decision.fwClass) return capitalize(decision.fwClass);
  return 'Fairway wood';
}

/** A filler by the name golfers use: "5-wood", "4-hybrid". */
function fillerName(t: SecondarySlotType, loft: number): string {
  return t === 'fairway-wood' ? woodNameForLoft(loft) : hybridNameForLoft(loft);
}

/** Matches woodNameFromLoft in bagFitter; repeated here so this component
 *  does not pull the catalog into the client bundle. */
function woodNameForLoft(loft: number): string {
  if (loft <= 13.5) return 'strong 3-wood';
  if (loft <= 15.5) return '3-wood';
  if (loft <= 17.5) return '4-wood';
  if (loft <= 19) return '5-wood';
  if (loft <= 22.5) return '7-wood';
  if (loft <= 25) return '9-wood';
  if (loft <= 27) return '11-wood';
  return '13-wood';
}

/** Hybrids are named for the iron they replace (3-hybrid about 19°, 4-hybrid
 *  about 22°, 5-hybrid about 25°, 6-hybrid about 28°). */
function hybridNameForLoft(loft: number): string {
  if (loft <= 18) return '2-hybrid';
  if (loft <= 20) return '3-hybrid';
  if (loft <= 23) return '4-hybrid';
  if (loft <= 26) return '5-hybrid';
  if (loft <= 29) return '6-hybrid';
  return '7-hybrid';
}

function longIronTypeLabel(t: LongIronSlotType, woodName: string): string {
  if (t === 'high-loft-wood') return capitalize(woodName);
  if (t === 'utility-iron') return 'Utility iron';
  if (t === 'long-iron') return 'Long iron';
  return 'Hybrid';
}

/** The catalog pool the engine ranks for a long-iron slot type. */
function poolLabel(t: LongIronSlotType): string {
  if (t === 'high-loft-wood') return 'fairway wood';
  if (t === 'utility-iron') return 'utility iron';
  return 'hybrid';
}

function familyTraitLabel(f: string): string {
  if (f === 'max-forgiveness') return 'max forgiveness';
  if (f === 'draw-bias') return 'draw bias';
  if (f === 'low-spin') return 'low spin';
  if (f === 'players') return "players' shape";
  return 'versatile';
}
