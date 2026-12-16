/**
 * Launch-monitor LINK import — turn a shared report URL into structured fitting
 * data, so a user can paste a link instead of uploading a PDF.
 *
 * Security model (this runs server-side only):
 *  - We NEVER fetch the user's URL directly. We parse it, validate the host
 *    against a provider allowlist, extract a report id (validated shape), and
 *    then call the provider's OWN hardcoded API endpoint with that id. So the
 *    only outbound request is to a known launch-monitor host — no SSRF surface
 *    for arbitrary/internal URLs.
 *  - Providers are pluggable: add a new {hosts, matchUrl, parse} to PROVIDERS.
 *
 * Today: TrackMan (web-dynamic-reports.trackmangolf.com). Others slot in later.
 */

import { clubClassFromTrackman } from './clubModels';
import { dropBadShots } from './shotFilter';

const MS_TO_MPH = 2.2369362921;
const M_TO_YDS = 1.0936132983;
const M_TO_FT = 3.280839895;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LMShot {
  clubSpeedMph?: number;
  ballSpeedMph?: number;
  smashFactor?: number;
  carryYds?: number;
  totalYds?: number;
  spinRpm?: number;
  launchDeg?: number;
  attackDeg?: number;
  clubPathDeg?: number;
  faceAngleDeg?: number;
  // Ball-flight shape — the metrics that decide a gap/approach club (a fairway
  // wood/hybrid/iron fitting lives or dies on descent angle + apex, not smash).
  landingAngleDeg?: number; // descent angle — green-holding power
  apexFt?: number;          // peak height
  hangTimeSec?: number;
}

export interface LMSession {
  label: string; // cleaned tag, e.g. "Low-spin driver rehit"
  club?: string; // generic club type, e.g. "Driver"
  n: number; // shots averaged
  /** Misreads and mishits left out of the average (see shotFilter). */
  leftOut?: number;
  avg: LMShot;
}

export interface LMReport {
  provider: string;
  providerLabel: string;
  date?: string;
  sessions: LMSession[];
}

/** Pre-fill shape — mirrors /api/extract so the intakes consume it unchanged. */
export interface LMPrefill {
  playerName?: string;
  clubSpeedMph: number | null;
  ballSpeedMph: number | null;
  attackAngleDeg: number | null;
  launchAngleDeg: number | null;
  backspinRpm: number | null;
  smashFactor: number | null;
  clubPathDeg: number | null;
  faceAngleDeg: number | null;
  landingAngleDeg: number | null;
  apexFt: number | null;
  source: 'lm-link' | 'lm-file';
  provider: string;
  sessionLabel: string;
}

interface LMProvider {
  id: string;
  label: string;
  /** Host suffixes this provider owns (used for the allowlist + routing). */
  hosts: string[];
  parse: (url: URL) => Promise<LMReport>;
}

function avg(nums: number[]): number | undefined {
  const xs = nums.filter((n) => typeof n === 'number' && Number.isFinite(n));
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined;
}
const r1 = (n?: number) => (n === undefined ? undefined : Math.round(n * 10) / 10);
const r2 = (n?: number) => (n === undefined ? undefined : Math.round(n * 100) / 100);
const rN = (n?: number) => (n === undefined ? undefined : Math.round(n));

// ─── TrackMan ───────────────────────────────────────────────────────────────

/** The report API behind TrackMan's shared-report viewer. Kept in a server
 *  setting rather than in the code; when it isn't set, link import is off and
 *  the PDF upload still works. */
function trackmanReportApi(): string | undefined {
  return process.env.TRACKMAN_REPORT_API_URL || undefined;
}

interface TmMeasurement {
  ClubSpeed?: number;
  BallSpeed?: number;
  SmashFactor?: number;
  Carry?: number;
  Total?: number;
  SpinRate?: number;
  LaunchAngle?: number;
  AttackAngle?: number;
  ClubPath?: number;
  FaceAngle?: number;
  LandingAngle?: number; // degrees — descent angle (green-holding)
  MaxHeight?: number;    // metres — apex
  HangTime?: number;     // seconds
}
export interface TmStrokeGroup {
  Club?: string;
  Tags?: string[];
  Date?: string;
  Strokes?: Array<{ Measurement?: TmMeasurement }>;
}
interface TmReport {
  StrokeGroups?: TmStrokeGroup[];
}

function cleanTag(g: TmStrokeGroup): string {
  const tags = (g.Tags ?? []).map((t) => t.trim()).filter(Boolean);
  const label = tags.join(' ').replace(/\s+/g, ' ').trim();
  return label || g.Club || 'Session';
}

/** True when the JSON looks like a TrackMan report (content validation). */
function looksLikeTmReport(d: unknown): d is TmReport {
  return (
    !!d &&
    typeof d === 'object' &&
    Array.isArray((d as TmReport).StrokeGroups) &&
    (d as TmReport).StrokeGroups!.length > 0
  );
}

/** One TrackMan shot in our units. TrackMan sends metres and m/s. */
function tmShot(m: TmMeasurement): LMShot {
  const v = (k: keyof TmMeasurement, scale = 1) => {
    const x = m[k];
    return typeof x === 'number' && Number.isFinite(x) ? x * scale : undefined;
  };
  return {
    clubSpeedMph: v('ClubSpeed', MS_TO_MPH),
    ballSpeedMph: v('BallSpeed', MS_TO_MPH),
    smashFactor: v('SmashFactor'),
    carryYds: v('Carry', M_TO_YDS),
    totalYds: v('Total', M_TO_YDS),
    spinRpm: v('SpinRate'),
    launchDeg: v('LaunchAngle'),
    attackDeg: v('AttackAngle'),
    clubPathDeg: v('ClubPath'),
    faceAngleDeg: v('FaceAngle'),
    landingAngleDeg: v('LandingAngle'),
    apexFt: v('MaxHeight', M_TO_FT),
    hangTimeSec: v('HangTime'),
  };
}

/** TrackMan's stroke groups as sessions, each averaged without its misreads and
 *  mishits. A group with no usable shot is dropped. */
export function trackmanSessions(groups: TmStrokeGroup[]): LMSession[] {
  return groups
    .map((g): LMSession | null => {
      const shots = (g.Strokes ?? []).flatMap((s) => (s.Measurement ? [tmShot(s.Measurement)] : []));
      const { kept, leftOut } = dropBadShots(shots, clubClassFromTrackman(g.Club));
      if (kept.length === 0) return null;
      const mean = (k: keyof LMShot) => avg(kept.map((s) => s[k]).filter((v): v is number => v !== undefined));
      return {
        label: cleanTag(g),
        club: g.Club,
        n: kept.length,
        leftOut,
        avg: {
          clubSpeedMph: r1(mean('clubSpeedMph')) || undefined,
          ballSpeedMph: r1(mean('ballSpeedMph')) || undefined,
          smashFactor: r2(mean('smashFactor')),
          carryYds: r1(mean('carryYds')) || undefined,
          totalYds: r1(mean('totalYds')) || undefined,
          spinRpm: rN(mean('spinRpm')),
          launchDeg: r1(mean('launchDeg')),
          attackDeg: r1(mean('attackDeg')),
          clubPathDeg: r1(mean('clubPathDeg')),
          faceAngleDeg: r1(mean('faceAngleDeg')),
          landingAngleDeg: r1(mean('landingAngleDeg')),
          apexFt: r1(mean('apexFt')) || undefined,
          hangTimeSec: r1(mean('hangTimeSec')),
        },
      };
    })
    .filter((s): s is LMSession => s !== null);
}

async function parseTrackman(url: URL): Promise<LMReport> {
  // TrackMan issues two link shapes: web-dynamic-reports.../?r=<id> and
  // mytrackman.com/DynamicReport?ReportId=<id> (redirects to the same viewer).
  // Both resolve against the same report API, so accept either param.
  const reportId = url.searchParams.get('r') ?? url.searchParams.get('ReportId');
  if (!reportId || !UUID_RE.test(reportId)) {
    throw new LmError('That TrackMan link is missing a valid report id.', 'bad-id');
  }

  const api = trackmanReportApi();
  if (!api) {
    throw new LmError('Link import isn’t available right now. Upload the report PDF instead.', 'unavailable');
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  let res: Response;
  try {
    res = await fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ReportId: reportId }),
      signal: ctrl.signal,
      redirect: 'error', // never follow a redirect off the known host
    });
  } catch {
    throw new LmError('Could not reach TrackMan to read that report.', 'fetch-failed');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new LmError('TrackMan could not find that report (it may be private or expired).', 'not-found');

  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > 8_000_000) throw new LmError('That report is too large to process.', 'too-large');

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new LmError('That link did not return a readable launch-monitor report.', 'unparseable');
  }
  if (!looksLikeTmReport(data)) {
    throw new LmError('That does not look like a launch-monitor report.', 'not-lm');
  }

  const sessions = trackmanSessions(data.StrokeGroups ?? []);
  if (sessions.length === 0) throw new LmError('That report has no readable shot data.', 'empty');
  return { provider: 'trackman', providerLabel: 'TrackMan', sessions };
}

// ─── Registry + dispatch ──────────────────────────────────────────────────────

const PROVIDERS: LMProvider[] = [
  {
    id: 'trackman',
    label: 'TrackMan',
    hosts: ['trackmangolf.com', 'mytrackman.com'],
    parse: parseTrackman,
  },
];

export class LmError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export function supportedProviderLabels(): string[] {
  return PROVIDERS.map((p) => p.label);
}

function hostAllowed(host: string, suffixes: string[]): boolean {
  const h = host.toLowerCase();
  return suffixes.some((s) => h === s || h.endsWith('.' + s));
}

/** Validate + route a pasted URL to its provider. Throws LmError on anything
 *  off the allowlist (the SSRF gate) or malformed. */
export async function importLmUrl(raw: string): Promise<LMReport> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new LmError('That is not a valid link.', 'bad-url');
  }
  if (url.protocol !== 'https:') throw new LmError('Only https links are supported.', 'not-https');

  const provider = PROVIDERS.find((p) => hostAllowed(url.hostname, p.hosts));
  if (!provider) {
    throw new LmError(
      `We can only read launch-monitor links from: ${supportedProviderLabels().join(', ')}.`,
      'unsupported'
    );
  }
  return provider.parse(url);
}

/** Map one session to the /api/extract pre-fill shape the intakes consume. */
export function sessionToPrefill(s: LMSession, report: LMReport): LMPrefill {
  const a = s.avg;
  return {
    clubSpeedMph: a.clubSpeedMph ?? null,
    ballSpeedMph: a.ballSpeedMph ?? null,
    attackAngleDeg: a.attackDeg ?? null,
    launchAngleDeg: a.launchDeg ?? null,
    backspinRpm: a.spinRpm ?? null,
    smashFactor: a.smashFactor ?? null,
    clubPathDeg: a.clubPathDeg ?? null,
    faceAngleDeg: a.faceAngleDeg ?? null,
    landingAngleDeg: a.landingAngleDeg ?? null,
    apexFt: a.apexFt ?? null,
    source: report.provider === 'foresight' ? 'lm-file' : 'lm-link',
    provider: report.provider,
    sessionLabel: s.label,
  };
}

/**
 * A multi-session import as the learning log stores it: one head per session,
 * built here on the server from what the provider returned (never from numbers
 * a browser posts). /api/fitting-observations range-checks each head again.
 */
export function observedHeadsFromLmSessions(sessions: LMSession[]): Record<string, unknown>[] {
  return sessions.map((s) => ({
    tag: s.label || 'session',
    // Club class decides WHICH model this head is learned against — a wood
    // must never be scored on the driver window.
    clubClass: clubClassFromTrackman(s.club),
    n: s.n,
    avg: {
      clubSpeed: s.avg.clubSpeedMph,
      ballSpeed: s.avg.ballSpeedMph,
      smash: s.avg.smashFactor,
      carry: s.avg.carryYds,
      total: s.avg.totalYds,
      spin: s.avg.spinRpm,
      launchAngle: s.avg.launchDeg,
      attackAngle: s.avg.attackDeg,
      // Descent + apex — the deciding metrics for an approach club.
      landingAngleDeg: s.avg.landingAngleDeg,
      apexFt: s.avg.apexFt,
    },
  }));
}

/**
 * The sessions of an imported file that can teach the model anything. A driver
 * target depends on club speed and attack angle, and a monitor only reads those
 * with club markers on the head, so a driver session without them is used for
 * the golfer's own fitting and nothing else.
 */
export function learnableSessions(sessions: LMSession[]): LMSession[] {
  return sessions.filter(
    (s) =>
      clubClassFromTrackman(s.club) !== 'driver' || (s.avg.clubSpeedMph !== undefined && s.avg.attackDeg !== undefined)
  );
}

/** Where a multi-session import waits (1 hour) for the user's consent. */
export const lmImportKey = (importId: string) => `lmimport:${importId}`;
export const isImportId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
