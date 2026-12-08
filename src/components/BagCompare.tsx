import type { ClubPick, SecondarySlotType, LongIronSlotType } from '@/lib/bagFitter';
import type { BagFitResult } from '@/app/api/bag-fit/route';
import type { SwingProfile } from '@/lib/types';
import { SpecTable } from '@/components/blocks/Tables';

/**
 * What the player carries now against this fit, slot by slot.
 *
 * Renders only when the player entered current top-of-bag gear (optional in
 * the intake). Their current gear never changes the fit; it is shown so they
 * can compare. Three rows map the three captured slots to the engine's three
 * result slots (below the driver / next club down / long-iron slot).
 */

type CurrentBag = NonNullable<SwingProfile['currentTopOfBag']>;
type Gear = NonNullable<CurrentBag['belowDriver']>;

const SECONDARY_LABEL: Record<SecondarySlotType, string> = {
  'fairway-wood': 'Fairway wood',
  hybrid: 'Hybrid',
};
const LONGIRON_LABEL: Record<LongIronSlotType, string> = {
  'long-iron': 'Long iron',
  'utility-iron': 'Utility iron',
  hybrid: 'Hybrid',
  'high-loft-wood': 'High-loft wood',
};

function pickName(p?: ClubPick): string | null {
  return p ? `${p.club.brand} ${p.club.model}` : null;
}
function pickLoft(p?: ClubPick): number | undefined {
  return p ? p.stampedLoft + p.adjustment : undefined;
}

interface Row {
  slot: string;
  now?: Gear;
  recLabel: string;
  recPick?: ClubPick;
  recLoft?: number;
}

export default function BagCompare({ current, result }: { current: CurrentBag; result: BagFitResult }) {
  const { topSlot, secondary, longIron } = result;

  const topRecLabel =
    topSlot.decision.primary === 'mini-driver'
      ? 'Mini-driver'
      : capitalize(topSlot.decision.fwClass || 'fairway wood');

  const firstFiller = secondary.slots[0];
  const midRecLabel =
    secondary.numSlots === 0
      ? 'No club here'
      : firstFiller
        ? SECONDARY_LABEL[firstFiller.decision.type]
        : '—';

  const longType = longIron.decision.type;
  const longRecLabel =
    longType === 'long-iron'
      ? `The ${longIron.decision.ironLabel} from your iron set`
      : LONGIRON_LABEL[longType];

  const rows: Row[] = [
    {
      slot: 'Below the driver',
      now: current.belowDriver,
      recLabel: topRecLabel,
      recPick: topSlot.primaryPicks[0],
      recLoft: topSlot.decision.targetLoftPrimary,
    },
    {
      slot: 'Next club down',
      now: current.midWoodHybrid,
      recLabel: midRecLabel,
      recPick: firstFiller?.picks[0],
      recLoft: firstFiller?.decision.targetLoft,
    },
    {
      slot: `${longIron.decision.ironLabel} slot`,
      now: current.longIron,
      recLabel: longRecLabel,
      recPick: longIron.picks[0],
      recLoft: longIron.decision.targetLoft,
    },
  ];

  return (
    <section className="fit-step">
      <h2>Against what you carry now</h2>
      <p>
        The clubs you entered did not change the fit. They are here so you can see, slot by slot, where this fit
        differs from your bag.
      </p>
      <SpecTable
        head={['Slot', 'You carry now', 'This fit', 'Loft change']}
        rows={rows.map(compareCells)}
        label="What you carry now against this fit"
      />
      <p className="fit-meta">
        Loft change is this fit&apos;s loft minus yours. A club named in this fit is the first of the engine&apos;s
        picks for that slot; the steps above list the others.
      </p>
    </section>
  );
}

function compareCells(row: Row): string[] {
  const now = row.now;
  const nowText = now
    ? [now.club || now.type, now.loftDeg != null ? `${now.loftDeg}°` : ''].filter(Boolean).join(', ') || null
    : null;
  const recName = pickName(row.recPick);
  const recLoft = pickLoft(row.recPick) ?? row.recLoft;
  const recText = [row.recLabel, recLoft != null ? `${recLoft}°` : ''].filter(Boolean).join(' at ');

  let change = '—';
  if (now?.loftDeg != null && recLoft != null && row.recLabel !== 'No club here') {
    const d = Math.round((recLoft - now.loftDeg) * 100) / 100;
    change = d === 0 ? 'same' : d > 0 ? `+${d}°` : `−${Math.abs(d)}°`;
  }

  return [row.slot, nowText ?? 'not entered', recName ? `${recText}, ${recName}` : recText, change];
}

function capitalize(s: string): string {
  return s.replace(/^./, (c) => c.toUpperCase());
}
