import type { GrintPrefill } from './grintMapping';
import type { GrintSignals } from './types';
import { estimateSpeedFromDistance } from './fittingEngine';
import { draftHas, type DraftValues } from './formDraft';

/**
 * What a Grint connection fills in, and the plain-language rows the
 * "The Grint connected" panel shows for it. One plan per intake, so the
 * fields that get filled and the rows that describe them can't disagree.
 * A field the golfer already answered (restored from their draft) is kept.
 */

/** The parts of GET /api/grint/me the intakes read. */
export interface GrintMe {
  connected: boolean;
  prefill?: GrintPrefill;
  grintSignals?: GrintSignals;
}

export interface GrintRow {
  /** Stable id, for a row the page finishes later (the shaft match). */
  key: string;
  label: string;
  value: string;
  /** What happened to it: filled in, kept your answer, not used and why. */
  use: string;
}

export interface GrintStat {
  label: string;
  value: string;
}

const HANDICAP_LABEL: Record<string, string> = {
  scratch_plus: 'Scratch / +',
  low_1to7: '1–7',
  mid_8to14: '8–14',
  highMid_15to20: '15–20',
  high_21plus: '21+',
};

const KEPT = 'Kept your answer';

/** Grint stores a plus handicap as a negative index. */
export function formatIndex(n: number): string {
  const r = Math.round(Math.abs(n) * 10) / 10;
  return n < 0 ? `+${r}` : String(r);
}

function handicapRow(p: GrintPrefill, kept: boolean, use: string): GrintRow {
  const value =
    typeof p.handicapIndexRaw === 'number'
      ? `${formatIndex(p.handicapIndexRaw)} index`
      : HANDICAP_LABEL[p.handicap ?? ''] ?? String(p.handicap);
  return { key: 'handicap', label: 'Handicap', value, use: kept ? KEPT : use };
}

function handLabel(d: string): string {
  return d === 'Left Handed' ? 'Left-handed' : 'Right-handed';
}

/** Speed estimated from the driver distance in the golfer's Grint bag. */
function speedFromDistance(
  p: GrintPrefill,
  kept: boolean
): { mph?: number; row?: GrintRow } {
  const yds = p.currentDriverDistanceYds;
  if (typeof yds !== 'number' || yds <= 0) return {};
  const mph = estimateSpeedFromDistance(yds);
  const base = { key: 'distance', label: 'Driver distance', value: `${Math.round(yds)} yds` };
  if (kept) return { row: { ...base, use: 'Not used: you entered your own speed' } };
  return { mph, row: { ...base, use: `Sets club speed to ${mph} mph, an estimate` } };
}

// ─── Driver + shaft ────────────────────────────────────────────────────────

export interface DriverFills {
  speed?: string;
  hcp?: string;
  dex?: 'Right Handed' | 'Left Handed';
  curId?: string;
  curLoft?: string;
  curShaft?: string;
}

export function planDriverPrefill(
  p: GrintPrefill,
  draft: DraftValues | null
): { fills: DriverFills; rows: GrintRow[] } {
  const fills: DriverFills = {};
  const rows: GrintRow[] = [];

  if (p.handicap) {
    const kept = draftHas(draft, 'hcp');
    if (!kept) fills.hcp = p.handicap;
    rows.push(handicapRow(p, kept, `Fills in Handicap: ${HANDICAP_LABEL[p.handicap] ?? p.handicap}`));
  }
  if (p.dexterity) {
    // Hand defaults to right-handed, so only a left-handed answer counts as kept.
    const kept = draft?.dex === 'Left Handed' && p.dexterity !== 'Left Handed';
    if (!kept) fills.dex = p.dexterity;
    rows.push({ key: 'hand', label: 'Hand', value: handLabel(p.dexterity), use: kept ? KEPT : 'Fills in Hand' });
  }
  if (p.currentDriver) {
    const row = { key: 'driver', label: 'Driver', value: p.currentDriver };
    if (p.currentDriverMatched && p.currentDriverId) {
      const kept = draftHas(draft, 'curId');
      if (!kept) fills.curId = p.currentDriverId;
      rows.push({ ...row, use: kept ? KEPT : 'Fills in Current driver' });
    } else {
      rows.push({ ...row, use: 'Not in our catalog, so not filled in' });
    }
  }
  if (typeof p.currentLoftDeg === 'number') {
    const kept = draftHas(draft, 'curLoft');
    if (!kept) fills.curLoft = String(p.currentLoftDeg);
    rows.push({ key: 'loft', label: 'Loft', value: `${p.currentLoftDeg}°`, use: kept ? KEPT : 'Fills in Loft' });
  }
  if (p.currentShaftModel) {
    const kept = draftHas(draft, 'curShaft');
    if (!kept) fills.curShaft = p.currentShaftModel;
    const value = p.currentShaftFlex ? `${p.currentShaftModel} (${p.currentShaftFlex})` : p.currentShaftModel;
    rows.push({ key: 'shaft', label: 'Shaft', value, use: kept ? KEPT : 'Fills in Shaft' });
  }
  const speed = speedFromDistance(p, draftHas(draft, 'speed') || draftHas(draft, 'distance'));
  if (speed.mph) fills.speed = String(speed.mph);
  if (speed.row) rows.push(speed.row);

  return { fills, rows };
}

// ─── Top of bag ────────────────────────────────────────────────────────────

export interface BagFills {
  hcp?: string;
  dex?: 'Right Handed' | 'Left Handed';
  driverCarry?: string;
  belowCarry?: string;
  midCarry?: string;
  longType?: string;
  longCarry?: string;
}

export function planBagPrefill(
  p: GrintPrefill,
  draft: DraftValues | null
): { fills: BagFills; rows: GrintRow[] } {
  const fills: BagFills = {};
  const rows: GrintRow[] = [];

  if (p.handicap) {
    const kept = draftHas(draft, 'hcp');
    if (!kept) fills.hcp = p.handicap;
    rows.push(handicapRow(p, kept, `Fills in Handicap: ${HANDICAP_LABEL[p.handicap] ?? p.handicap}`));
  }
  if (p.dexterity) {
    const kept = draft?.dex === 'Left Handed' && p.dexterity !== 'Left Handed';
    if (!kept) fills.dex = p.dexterity;
    rows.push({ key: 'hand', label: 'Hand', value: handLabel(p.dexterity), use: kept ? KEPT : 'Fills in Hand' });
  }

  const kc = p.knownCarries;
  const carry = (
    key: 'driverCarry' | 'belowCarry' | 'midCarry',
    label: string,
    yds: number | undefined,
    target: string
  ) => {
    if (yds === undefined) return;
    const kept = draftHas(draft, key);
    if (!kept) fills[key] = String(yds);
    rows.push({ key, label, value: `${yds} yds carry`, use: kept ? KEPT : `Fills in ${target}` });
  };
  carry('driverCarry', 'Driver', kc?.driverCarryYds, 'Driver carry');
  carry('belowCarry', 'Club below the driver', kc?.topSlotCarryYds, 'its carry');
  carry('midCarry', 'Next wood or hybrid', kc?.midCarryYds, 'its carry');
  if (kc?.longestIron) {
    const kept = draftHas(draft, 'longType');
    if (!kept) fills.longType = kc.longestIron;
    if (kc.longestIronCarryYds !== undefined && !draftHas(draft, 'longCarry')) {
      fills.longCarry = String(kc.longestIronCarryYds);
    }
    const value = kc.longestIronCarryYds !== undefined ? `${kc.longestIron}, ${kc.longestIronCarryYds} yds carry` : kc.longestIron;
    rows.push({ key: 'longIron', label: 'Longest iron', value, use: kept ? KEPT : 'Fills in Longest iron' });
  }

  return { fills, rows };
}

// ─── Shaft only ────────────────────────────────────────────────────────────

export interface ShaftFills {
  speed?: string;
  handicap?: string;
  currentHeadId?: string;
  currentLoftDeg?: string;
  /** Free text; the page matches it to a catalog shaft once the list loads. */
  shaftModel?: string;
}

export function planShaftPrefill(
  p: GrintPrefill,
  draft: DraftValues | null
): { fills: ShaftFills; rows: GrintRow[] } {
  const fills: ShaftFills = {};
  const rows: GrintRow[] = [];

  const speed = speedFromDistance(p, draftHas(draft, 'speed'));
  if (speed.mph) fills.speed = String(speed.mph);
  if (speed.row) rows.push(speed.row);

  if (p.handicap) {
    // No handicap question on this form: it only sets the assumed attack angle.
    fills.handicap = p.handicap;
    rows.push(handicapRow(p, false, "Used to estimate your attack angle if you don't enter one"));
  }
  if (p.currentDriver) {
    const row = { key: 'driver', label: 'Driver', value: p.currentDriver };
    if (p.currentDriverMatched && p.currentDriverId) {
      const kept = draftHas(draft, 'currentHeadId');
      if (!kept) fills.currentHeadId = p.currentDriverId;
      rows.push({ ...row, use: kept ? KEPT : 'Fills in Current driver' });
    } else {
      rows.push({ ...row, use: 'Not in our catalog, so not filled in' });
    }
  }
  if (typeof p.currentLoftDeg === 'number') {
    const kept = draftHas(draft, 'currentLoftDeg');
    if (!kept) fills.currentLoftDeg = String(p.currentLoftDeg);
    rows.push({ key: 'loft', label: 'Loft', value: `${p.currentLoftDeg}°`, use: kept ? KEPT : 'Fills in Loft' });
  }
  if (p.currentShaftModel) {
    const kept = draftHas(draft, 'currentShaftId');
    if (!kept) fills.shaftModel = p.currentShaftModel;
    const value = p.currentShaftFlex ? `${p.currentShaftModel} (${p.currentShaftFlex})` : p.currentShaftModel;
    // The page sets `use` once it has tried the catalog match.
    rows.push({ key: 'shaft', label: 'Shaft', value, use: kept ? KEPT : '' });
  }

  return { fills, rows };
}

// ─── Round stats (driver fit only) ─────────────────────────────────────────

const pct = (n: number) => `${Math.round(n)}%`;
const per = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** The round stats behind the driver nudge, as the golfer would read them.
 *  Null when the account has no rounds. */
export function roundStats(p: GrintPrefill): { heading: string; stats: GrintStat[] } | null {
  const s = p.signals;
  if (!s || s.sampleSize === 0) return null;
  const stats: GrintStat[] = [];
  if (s.trackedRoundCount === 0) {
    stats.push({ label: 'Fairways, greens, putts', value: 'Not logged in these rounds' });
  } else {
    if (s.avgFairwayPct !== null) stats.push({ label: 'Fairways hit', value: pct(s.avgFairwayPct) });
    if (s.avgGirPct !== null) stats.push({ label: 'Greens in regulation', value: pct(s.avgGirPct) });
    if (s.avgOb !== null) stats.push({ label: 'Out of bounds per round', value: per(s.avgOb) });
    if (s.avgPutts !== null) stats.push({ label: 'Putts per round', value: per(s.avgPutts) });
  }
  if (s.consistency !== 'unknown') {
    stats.push({ label: 'Round to round', value: s.consistency === 'erratic' ? 'Scores vary a lot' : 'Steady scores' });
  }
  if (s.trend !== 'unknown') {
    const t = { improving: 'Improving', declining: 'Rising', stable: 'Steady' }[s.trend];
    stats.push({ label: 'Handicap trend', value: t });
  }
  const tracked =
    s.trackedRoundCount > 0 && s.trackedRoundCount < s.sampleSize
      ? `; ${s.trackedRoundCount} with per-hole stats`
      : '';
  return { heading: `Your last ${s.sampleSize} round${s.sampleSize === 1 ? '' : 's'}${tracked}`, stats };
}

/** What the round stats do to the driver ranking. Mirrors the Grint nudges
 *  in scoreHeads() (src/lib/fittingEngine.ts). */
export function roundEffect(s: GrintSignals): string[] {
  const out: string[] = [];
  if (s.forgivenessHint === 'high') {
    out.push('Your fairway, out-of-bounds and scoring numbers lean the ranking toward the most forgiving heads.');
  } else if (s.forgivenessHint === 'medium') {
    out.push('Your fairway, out-of-bounds and scoring numbers lean the ranking slightly toward more forgiving heads.');
  }
  if (s.consistency === 'erratic') {
    out.push('Your scores vary a lot from round to round, so the least forgiving heads lose a few points.');
  }
  if (s.drivingDifficulty === 'tee-game-weakness') {
    out.push('Your tee shots look like the weak part of your scoring, so forgiving heads gain a few points.');
  }
  if (out.length === 0) out.push("Your round stats are in the normal range, so they don't change the ranking.");
  return out;
}
