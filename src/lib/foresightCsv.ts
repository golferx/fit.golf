/**
 * Foresight CSV import: the "Shot Analysis" export from the Foresight app.
 *
 * The file has a golfer's name on the first line, then one block per club:
 *
 *   Dr,Qi10 LS Smoke Black 6.5 60g       ← club, then whatever was typed for it
 *   ,Date,Time,Carry,Total,...           ← column names
 *   1,12/15/2026,...,"5.3 UP",...        ← one row per shot
 *   Average,,,...                        ← ignored: it counts misreads
 *
 * Columns are found by name, so a moved or added column doesn't shift the
 * numbers. The name, dates and times are never read. The file doesn't say
 * which units it is in, so the numbers are checked and a file that doesn't
 * look like yards, feet and mph is refused rather than guessed at.
 */
import { clubClassFromTrackman } from './clubModels';
import { LmError, type LMReport, type LMSession, type LMShot } from './lmImport';
import { dropBadShots } from './shotFilter';

/** Longest file accepted, in characters. A 100-shot session is about 25,000. */
export const MAX_CSV_CHARS = 1_000_000;
const MAX_SESSIONS = 30;

/** Split CSV text into rows of trimmed cells (quoted cells allowed). */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ''; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

/** "148.4" → 148.4, "5.3 UP" → 5.3, "1.2 DOWN" → -1.2, "" → undefined. */
function reading(cell: string | undefined): number | undefined {
  const m = /^([+-]?\d+(?:\.\d+)?)\s*([a-z-]*)$/i.exec(cell ?? '');
  if (!m) return undefined;
  const n = Number(m[1]);
  return /^d/i.test(m[2]) ? -n : n;
}

/** Foresight's short club names, in the form clubClassFromTrackman reads. */
function clubName(raw: string): string {
  const c = raw.trim().toLowerCase();
  if (/^(dr|d|1w|driver)$/.test(c)) return 'Driver';
  const m = /^(\d{1,2})\s*(w|wood|h|hy|hybrid|i|iron)$/.exec(c);
  if (m) return m[1] + (m[2][0] === 'w' ? 'Wood' : m[2][0] === 'h' ? 'Hybrid' : 'Iron');
  if (/^(p|g|a|u|s|l)w$/.test(c) || /^[4-6]\d°?$/.test(c)) return `${raw.trim().toUpperCase()} Wedge`;
  return raw.trim();
}

const mean = (xs: (number | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
};
const round = (n: number | undefined, places: number) => (n === undefined ? undefined : Number(n.toFixed(places)));
const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

/**
 * Throws when the kept shots can't be yards, feet and mph. Height gained for
 * the time in the air is about 2 in feet and 0.6 in metres; carry per mph of
 * ball speed is 1.1 to 1.9 in yards, under 1 for metres and km/h, and over 2.5
 * for m/s.
 */
function checkUnits(shots: LMShot[]): void {
  const climb = shots.flatMap((s) => (s.apexFt && s.hangTimeSec ? [s.apexFt / s.hangTimeSec ** 2] : []));
  const carry = shots.flatMap((s) => (s.carryYds && s.ballSpeedMph ? [s.carryYds / s.ballSpeedMph] : []));
  if ((climb.length && middle(climb) < 1) || (carry.length && (middle(carry) < 0.95 || middle(carry) > 2.3))) {
    throw new LmError(
      'The numbers in that file don’t look like yards and mph. Switch the Foresight app to imperial units and export it again.',
      'units'
    );
  }
}

export function parseForesightCsv(text: string): LMReport {
  if (text.length > MAX_CSV_CHARS) throw new LmError('That file is too large to read.', 'too-large');
  const rows = csvRows(text.replace(/^﻿/, ''));

  const sessions: LMSession[] = [];
  const all: LMShot[] = [];
  let title: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const head = rows[i];
    const col = (name: string) => head.indexOf(name);
    if (col('Ball Speed') < 0 || col('Carry') < 0 || col('Launch Angle') < 0) {
      if (head.some(Boolean) && head[0] !== 'Average') title = head;
      continue;
    }

    const shots: LMShot[] = [];
    while (i + 1 < rows.length && /^\d+$/.test(rows[i + 1][0])) {
      const r = rows[++i];
      const at = (name: string) => (col(name) < 0 ? undefined : reading(r[col(name)]));
      shots.push({
        clubSpeedMph: at('Club Speed') ?? at('Club Speed at Impact'),
        ballSpeedMph: at('Ball Speed'),
        smashFactor: at('Smash Factor'),
        carryYds: at('Carry'),
        totalYds: at('Total'),
        spinRpm: at('Total Spin') ?? at('Back Spin'),
        launchDeg: at('Launch Angle'),
        attackDeg: at('Angle of Attack'),
        landingAngleDeg: at('Descent Angle'),
        apexFt: at('Peak Height'),
        hangTimeSec: at('Hang Time'),
        // Path and face are left out: the file gives them as in-to-out and
        // open or closed, and doesn't say whether the golfer is left-handed.
      });
    }

    const club = clubName(title[0] ?? '');
    const label = title.slice(1).filter(Boolean).join(' ');
    title = [];
    const { kept, leftOut } = dropBadShots(shots, clubClassFromTrackman(club));
    if (kept.length === 0) continue;
    all.push(...kept);
    const avg = (key: keyof LMShot, places: number) => round(mean(kept.map((s) => s[key])), places);
    sessions.push({
      label: label || club || 'Session',
      club: club || undefined,
      n: kept.length,
      leftOut,
      avg: {
        clubSpeedMph: avg('clubSpeedMph', 1),
        ballSpeedMph: avg('ballSpeedMph', 1),
        smashFactor: avg('smashFactor', 2),
        carryYds: avg('carryYds', 1),
        totalYds: avg('totalYds', 1),
        spinRpm: avg('spinRpm', 0),
        launchDeg: avg('launchDeg', 1),
        attackDeg: avg('attackDeg', 1),
        landingAngleDeg: avg('landingAngleDeg', 1),
        apexFt: avg('apexFt', 1),
        hangTimeSec: avg('hangTimeSec', 1),
      },
    });
  }

  if (sessions.length === 0) {
    throw new LmError('We couldn’t find any shots in that file. We can read the CSV export from the Foresight app.', 'empty');
  }
  if (sessions.length > MAX_SESSIONS) throw new LmError('That file has too many clubs to read at once.', 'too-large');
  checkUnits(all);
  return { provider: 'foresight', providerLabel: 'Foresight', sessions };
}
