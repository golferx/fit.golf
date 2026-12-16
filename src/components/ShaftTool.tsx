'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import LmLinkInput from '@/components/LmLinkInput';
import { CSV_ACCEPT, isCsvFile, LmImportResult, useLmImport } from '@/components/LmImport';
import ConsentCheckbox from '@/components/ConsentCheckbox';
import { useGrint, GrintConnect, GrintConnected, GrintLoading } from '@/components/GrintSource';
import { Answer, AnswerCell, Disclosure } from '@/components/blocks/Answer';
import { RankTable, SpecTable, type RankColumn, type RankRow } from '@/components/blocks/Tables';
import { track } from '@/lib/analytics';
import { answered, draftValues, field, restoreDraft, saveDraft } from '@/lib/formDraft';
import { planShaftPrefill, type GrintRow } from '@/lib/grintPanel';
import { getShopLinks } from '@/lib/affiliateLinks';
import { FEATURES } from '@/lib/features';
import { REPO_URL } from '@/lib/siteMeta';
import type { LMPrefill } from '@/lib/lmImport';
import type { ShaftFitResult, RankedShaft } from '@/lib/shaftFitEngine';
import type { CurrentHead, ShaftFamily } from '@/lib/shaftCatalog';

type Opt = { label: string; value: string };

/** Choice pills: a radio group of toggle buttons, the same control the driver
 *  and bag intakes use for short, enumerated choices. */
function Pills({
  options,
  value,
  onChange,
  labelledBy,
}: {
  options: Opt[];
  value: string;
  onChange: (v: string) => void;
  labelledBy?: string;
}) {
  return (
    <div className="pref-pills" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`pref-pill${value === o.value ? ' active' : ''}`} onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Standalone shaft tool: intake, then the shaft fit (answer, window, ranking,
 * the rules the top pick met, the current-shaft assessment and the data asks).
 * Powered by /api/shaft-fit over fit.golf's shaft catalogs.
 *
 * Mounted at /shafts and as the homepage's shaft mode.
 */

type Stage = 'intake' | 'loading' | 'results';

/** Picker rows from /api/shaft-catalog. */
interface PickerShaft {
  id: string;
  brand: string;
  model: string;
  weightClasses: { weightClass: string; weightG: number }[];
}
type PickerHead = Pick<CurrentHead, 'id' | 'brand' | 'model' | 'lofts' | 'adjustable'>;

/** The answers a fit was run with that decide what can still separate a tie. */
interface Asked {
  priority: 'distance' | 'balanced' | 'accuracy';
  feel: 'smooth' | 'neutral' | 'stout';
  head: boolean;
}

interface Props {
  /** When provided, renders a "Back to fitting choices" link — used when the
   *  tool is embedded as a mode on the homepage. Omitted on the standalone
   *  /shafts route. */
  onBack?: () => void;
}

const AOA_OPTIONS = ['Slightly down (−1° to −3°)', 'Level / neutral', 'Slightly up (+1° to +3°)', 'Not sure'];

export default function ShaftTool({ onBack }: Props = {}) {
  const [stage, setStage] = useState<Stage>('intake');
  const [result, setResult] = useState<ShaftFitResult | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Intake state — common
  const [speed, setSpeed] = useState('');
  const [tempo, setTempo] = useState<'smooth' | 'moderate' | 'aggressive'>('moderate');
  const [launchGoal, setLaunchGoal] = useState<'lower' | 'keep' | 'higher'>('keep');
  const [spinGoal, setSpinGoal] = useState<'lower' | 'keep' | 'higher'>('keep');
  const [feel, setFeel] = useState<'smooth' | 'neutral' | 'stout'>('neutral');
  const [priority, setPriority] = useState<'distance' | 'balanced' | 'accuracy'>('balanced');
  const [shotShape, setShotShape] = useState<'' | 'straight' | 'one-way' | 'two-way'>('');
  const [conditions, setConditions] = useState<'' | 'calm' | 'windy' | 'soft-cold' | 'altitude'>('');

  // Per-field delivery inputs. Each dimension is independently EITHER an
  // estimate (descriptor/pills) OR an exact number — users mix freely
  // ("I know my spin but not my attack angle"). The engine's resolver
  // already takes measured-or-described-or-absent per field.
  const [aoaMode, setAoaMode] = useState<'estimate' | 'exact'>('estimate');
  const [atkDesc, setAtkDesc] = useState('Not sure');
  const [aoaDeg, setAoaDeg] = useState('');

  const [spinMode, setSpinMode] = useState<'estimate' | 'exact'>('estimate');
  const [spinCategory, setSpinCategory] = useState<'low' | 'ok' | 'high'>('ok');
  const [spinRpm, setSpinRpm] = useState('');

  // Optional extra launch numbers (PDF-fillable; not core scoring inputs yet).
  const [launchAngle, setLaunchAngle] = useState('');
  const [ballSpeed, setBallSpeed] = useState('');
  const [landing, setLanding] = useState('');
  const [apex, setApex] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Current shaft picker — sourced from the shaft catalog.
  const [families, setFamilies] = useState<PickerShaft[]>([]);
  const [currentShaftId, setCurrentShaftId] = useState('');
  const [currentWeightClass, setCurrentWeightClass] = useState('');

  // Current driver HEAD + loft — optional CONTEXT to sharpen the shaft pick
  // (the head's launch/spin character tempers the rec; an adjustable hosel
  // makes loft a cheaper lever than a shaft swap). Sourced from heads.json.
  const [heads, setHeads] = useState<PickerHead[]>([]);
  const [currentHeadId, setCurrentHeadId] = useState('');
  const [currentLoftDeg, setCurrentLoftDeg] = useState('');

  // ── The Grint pre-fill ─────────────────────────────────────────────────
  // The Grint is a CONTEXT source, not a launch monitor: it fills handicap,
  // current driver/shaft, and a speed PROXY from self-reported driver
  // distance, never measured spin/AoA. Every field it fills stays
  // overridable, and the panel lists what came in and what it did.
  const [grintRows, setGrintRows] = useState<GrintRow[]>([]);
  const [grintHandicap, setGrintHandicap] = useState<string | undefined>(undefined);
  const [speedFromGrint, setSpeedFromGrint] = useState(false);
  const [grintShaftModel, setGrintShaftModel] = useState<string | undefined>(undefined);
  const [grintShaftMatch, setGrintShaftMatch] = useState<'pending' | 'matched' | 'none'>('pending');

  // Every answer, by name: saved before leaving for The Grint and restored on
  // the way back (consent is not kept; it is ticked fresh).
  const draftFields = {
    speed: field(speed, setSpeed), tempo: field(tempo, setTempo), launchGoal: field(launchGoal, setLaunchGoal),
    spinGoal: field(spinGoal, setSpinGoal), feel: field(feel, setFeel), priority: field(priority, setPriority),
    shotShape: field(shotShape, setShotShape), conditions: field(conditions, setConditions),
    aoaMode: field(aoaMode, setAoaMode), atkDesc: field(atkDesc, setAtkDesc), aoaDeg: field(aoaDeg, setAoaDeg),
    spinMode: field(spinMode, setSpinMode), spinCategory: field(spinCategory, setSpinCategory), spinRpm: field(spinRpm, setSpinRpm),
    launchAngle: field(launchAngle, setLaunchAngle), ballSpeed: field(ballSpeed, setBallSpeed),
    landing: field(landing, setLanding), apex: field(apex, setApex),
    currentShaftId: field(currentShaftId, setCurrentShaftId), currentWeightClass: field(currentWeightClass, setCurrentWeightClass),
    currentHeadId: field(currentHeadId, setCurrentHeadId), currentLoftDeg: field(currentLoftDeg, setCurrentLoftDeg),
  };

  const grint = useGrint({
    draftKey: 'shaft',
    onRestore: (d) => restoreDraft(draftFields, d),
    onConnected: (me, d) => {
      // Answers already given (typed, or restored from the draft) are kept.
      const { fills, rows } = planShaftPrefill(me.prefill!, answered(d, draftValues(draftFields)));
      if (fills.speed) { setSpeed(fills.speed); setSpeedFromGrint(true); }
      if (fills.handicap) setGrintHandicap(fills.handicap);
      if (fills.currentHeadId) setCurrentHeadId(fills.currentHeadId);
      if (fills.currentLoftDeg) setCurrentLoftDeg(fills.currentLoftDeg);
      if (fills.shaftModel) setGrintShaftModel(fills.shaftModel);
      setGrintRows(rows);
      track('shaft_grint_prefilled', { fields: Object.keys(fills).length });
    },
  });

  // Match The Grint's free-text shaft model to a catalog shaft once they load.
  useEffect(() => {
    if (!grintShaftModel || currentShaftId || families.length === 0) return;
    const q = grintShaftModel.toLowerCase();
    const match = families.find(
      (f) => q.includes(f.model.toLowerCase()) || `${f.brand} ${f.model}`.toLowerCase().includes(q)
    );
    if (match) setCurrentShaftId(match.id);
    setGrintShaftMatch(match ? 'matched' : 'none');
  }, [grintShaftModel, families, currentShaftId]);

  // The shaft row is finished here, once the catalog match has been tried.
  const grintPanelRows = grintRows.map((r) =>
    r.key === 'shaft' && !r.use
      ? {
          ...r,
          use:
            grintShaftMatch === 'matched'
              ? 'Fills in Current shaft'
              : grintShaftMatch === 'none'
                ? 'Not in our catalog, so not filled in'
                : 'Looking for it in our catalog',
        }
      : r
  );

  useEffect(() => {
    (async () => {
      try {
        const data = await (await fetch('/api/shaft-catalog')).json();
        if (Array.isArray(data.shafts)) setFamilies(data.shafts);
        if (Array.isArray(data.heads)) setHeads(data.heads);
      } catch {
        /* pickers degrade to absent */
      }
    })();
  }, []);

  const currentFamily = families.find((f) => f.id === currentShaftId);
  const currentHead = heads.find((h) => h.id === currentHeadId);

  // Launch-monitor PDF → fills the measured fields + switches to data mode.
  // Reuses the same /api/extract endpoint as the driver and bag flows.
  // Apply a pasted-link launch-monitor prefill onto the shaft intake fields —
  // same fields the PDF upload fills.
  function applyLm(p: LMPrefill) {
    const filled: string[] = [];
    if (typeof p.clubSpeedMph === 'number' && p.clubSpeedMph > 0) { setSpeed(String(Math.round(p.clubSpeedMph))); filled.push('club speed'); }
    if (typeof p.attackAngleDeg === 'number') { setAoaDeg(String(p.attackAngleDeg)); setAoaMode('exact'); filled.push('attack angle'); }
    if (typeof p.backspinRpm === 'number' && p.backspinRpm > 0) { setSpinRpm(String(Math.round(p.backspinRpm))); setSpinMode('exact'); filled.push('spin rate'); }
    if (typeof p.launchAngleDeg === 'number' && p.launchAngleDeg > 0) { setLaunchAngle(String(p.launchAngleDeg)); filled.push('launch angle'); }
    if (typeof p.ballSpeedMph === 'number' && p.ballSpeedMph > 0) setBallSpeed(String(Math.round(p.ballSpeedMph)));
    if (typeof p.landingAngleDeg === 'number' && p.landingAngleDeg > 0) setLanding(String(p.landingAngleDeg));
    if (typeof p.apexFt === 'number' && p.apexFt > 0) setApex(String(Math.round(p.apexFt)));
  }

  async function handlePdf(file: File) {
    if (isCsvFile(file)) {
      setUploadMsg(null);
      await csv.run({ file });
      return;
    }
    if (file.type !== 'application/pdf') {
      setUploadMsg('Upload a PDF or a Foresight CSV.');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setUploadMsg('The PDF is over 3 MB. Export a text-based report and try again.');
      return;
    }
    setUploading(true);
    setUploadMsg(null);
    try {
      const b64 = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res((r.result as string).split(',')[1]);
        r.onerror = () => rej(new Error('File read failed'));
        r.readAsDataURL(file);
      });
      const resp = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pdfBase64: b64 }),
      });
      const data = await resp.json();
      if (!resp.ok || data.error) throw new Error(data.error ?? 'Could not read the report.');
      const p = data.profile ?? {};
      const filled: string[] = [];
      if (typeof p.clubSpeedMph === 'number' && p.clubSpeedMph > 0) {
        setSpeed(String(Math.round(p.clubSpeedMph)));
        filled.push('club speed');
      }
      if (typeof p.attackAngleDeg === 'number') {
        setAoaDeg(String(p.attackAngleDeg));
        setAoaMode('exact');
        filled.push('attack angle');
      }
      if (typeof p.backspinRpm === 'number' && p.backspinRpm > 0) {
        setSpinRpm(String(Math.round(p.backspinRpm)));
        setSpinMode('exact');
        filled.push('spin rate');
      }
      if (typeof p.launchAngleDeg === 'number' && p.launchAngleDeg > 0) {
        setLaunchAngle(String(p.launchAngleDeg));
        filled.push('launch angle');
      }
      if (typeof p.ballSpeedMph === 'number' && p.ballSpeedMph > 0) {
        setBallSpeed(String(Math.round(p.ballSpeedMph)));
      }
      if (typeof p.landingAngleDeg === 'number' && p.landingAngleDeg > 0) setLanding(String(p.landingAngleDeg));
      if (typeof p.apexHeightFt === 'number' && p.apexHeightFt > 0) setApex(String(Math.round(p.apexHeightFt)));
      setUploadMsg(
        filled.length
          ? `Read ${listJoin(filled)} from your report. They are filled in below as exact values; check them before running.`
          : 'Read the report, but found no launch numbers to use. Fill in what you know below.'
      );
      track('shaft_pdf_extract', { fields: filled.length });
    } catch (err) {
      setUploadMsg(err instanceof Error ? err.message : 'Could not read the report.');
    } finally {
      setUploading(false);
    }
  }

  // Consent gate — parity with the driver/bag/upload flows. Anonymised fitting
  // contribution is default-on, so every intake must obtain acceptance up front.
  const [consent, setConsent] = useState(false);
  // A Foresight CSV can hold several clubs, so it goes through the same import
  // and session picker as a TrackMan link instead of the PDF reader.
  const csv = useLmImport({ onApply: applyLm, tool: 'shaft', consent });
  const speedOk = speed !== '' && parseFloat(speed) >= 50 && parseFloat(speed) <= 140;
  const canSubmit = speedOk && consent;

  async function submit() {
    if (!canSubmit) return;
    setStage('loading');
    setError(null);
    try {
      const res = await fetch('/api/shaft-fit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            clubSpeedMph: parseFloat(speed),
            tempo,
            // Per-field delivery: each dimension is sent as a measured number
            // OR an estimate, independently. The engine resolves AoA
            // (measured/described/assumed) and derives spin category from rpm
            // when present — so a mixed profile (exact spin, estimated AoA)
            // just works.
            attackAngleDeg: aoaMode === 'exact' ? numOrUndef(aoaDeg) : undefined,
            attackAngleDesc:
              aoaMode === 'estimate' && !atkDesc.includes('Not sure') ? atkDesc : undefined,
            spinCategory: spinMode === 'estimate' ? spinCategory : 'ok',
            backspinRpm: spinMode === 'exact' ? numOrUndef(spinRpm) : undefined,
            launchAngleDeg: numOrUndef(launchAngle),
            ballSpeedMph: numOrUndef(ballSpeed),
            landingAngleDeg: numOrUndef(landing),
            apexFt: numOrUndef(apex),
            launchGoal,
            spinGoal,
            feelPreference: feel,
            priority,
            shotShape: shotShape || undefined,
            conditions: conditions || undefined,
            currentShaftId: currentShaftId || undefined,
            currentWeightClass: currentWeightClass || undefined,
            currentHeadId: currentHeadId || undefined,
            currentLoftDeg: numOrUndef(currentLoftDeg),
            // From The Grint (context only) — sharpens the AoA prior.
            handicap: grintHandicap,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Fit failed');
      setResult(data.result as ShaftFitResult);
      setAsked({ priority, feel, head: !!currentHeadId });
      setStage('results');
      track('shaft_fit_completed', {
        speed_band: parseFloat(speed) >= 105 ? '105plus' : parseFloat(speed) >= 97 ? '97-104' : parseFloat(speed) >= 84 ? '84-96' : 'under84',
        has_current: currentShaftId ? 1 : 0,
        has_head: currentHeadId ? 1 : 0,
        has_grint: grint.status === 'connected' ? 1 : 0,
        aoa_source: (data.result as ShaftFitResult).aoa.source,
        aoa_mode: aoaMode,
        spin_mode: spinMode,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setStage('intake');
    }
  }

  const showResults = stage === 'results' && result && asked;
  // Embedded on the homepage, the host page owns the <main> landmark.
  const Root = onBack ? 'div' : 'main';

  return (
    <Root className={`fit-main${showResults ? ' fit-main-wide' : ''}`}>
      {onBack && (
        <p className="fit-meta">
          <button type="button" className="fit-link" onClick={onBack}>
            Back to fitting choices
          </button>
        </p>
      )}

      {showResults ? (
        <ShaftResults result={result} asked={asked} onFitAgain={() => setStage('intake')} />
      ) : (
        <>
          <h1 className="fit-title">Driver shaft fitting</h1>
          <p className="fit-lede">
            Weight, flex, torque and bend profile from your speed, tempo and spin. Every
            shaft in the catalog is scored on the same rules, and the result lists the
            rules the top pick met.
          </p>
        </>
      )}

      {error && <div className="fit-error" role="alert">{error}</div>}

      {stage === 'loading' && <p className="fit-meta">Scoring every shaft in the catalog.</p>}

      {stage === 'intake' && (
        <div className="u-intake">
          <p className="u-intro">
            For each number, type it exactly if you know it or estimate it if you
            don&rsquo;t; mix freely. A launch-monitor report fills in what it can.
          </p>

          {/* Where the numbers come from. The Grint is a context source
              (handicap, current setup, speed proxy), not a launch monitor. */}
          <div className="u-sources">
            {grint.status === 'connected' ? (
              <GrintConnected
                rows={grintPanelRows}
                onDisconnect={() => { grint.disconnect('shaft_tool'); setGrintHandicap(undefined); }}
              />
            ) : grint.status === 'checking' && grint.cameBack ? (
              <GrintLoading />
            ) : (
              <GrintConnect
                returnTo="/shafts"
                source="shaft_tool"
                onLeave={() => saveDraft('shaft', draftValues(draftFields))}
                error={grint.error}
              />
            )}
            <label
              className="u-source"
              aria-busy={uploading || csv.busy}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileRef.current?.click();
                }
              }}
            >
              <input
                ref={fileRef} type="file" accept={`.pdf,${CSV_ACCEPT}`} style={{ display: 'none' }}
                disabled={uploading || csv.busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) handlePdf(f);
                }}
              />
              {uploading || csv.busy ? (
                <span>Reading your report…</span>
              ) : (
                <span className="u-source-txt">
                  <strong>Upload a launch-monitor report</strong>
                  <span className="u-source-sub">PDF from TrackMan, GCQuad, FlightScope and others, or a CSV from the Foresight app</span>
                </span>
              )}
            </label>
          </div>
          {uploadMsg && <div className="u-msg" role="status">{uploadMsg}</div>}
          {(csv.msg || csv.sessions) && <div className="lm-link"><LmImportResult lm={csv} /></div>}
          <LmLinkInput onApply={applyLm} tool="shaft" consent={consent} />

          <section className="u-group">
            <h2 className="u-eyebrow">Your swing</h2>
            <div className="u-field">
              <label className="u-label" htmlFor="shaft-speed">Driver swing speed (mph)</label>
              <input
                id="shaft-speed" type="number" className="form-input" placeholder="e.g. 98"
                value={speed} min={50} max={140}
                onChange={(e) => { setSpeed(e.target.value); setSpeedFromGrint(false); }}
              />
              {speedFromGrint && (
                <div className="form-hint">
                  Estimated from your driver distance in The Grint. Change it if you know your speed.
                </div>
              )}
            </div>
            <div className="u-field">
              <span className="u-label" id="shaft-tempo">Tempo (transition)</span>
              <Pills
                labelledBy="shaft-tempo"
                options={[
                  { label: 'Smooth', value: 'smooth' },
                  { label: 'Moderate', value: 'moderate' },
                  { label: 'Aggressive', value: 'aggressive' },
                ]}
                value={tempo}
                onChange={(v) => setTempo(v as typeof tempo)}
              />
            </div>
          </section>

          <section className="u-group">
            <h2 className="u-eyebrow">Your delivery</h2>
            {/* Attack angle — estimate or exact, per field */}
            <div className="u-field">
              <div className="u-labelrow">
                {aoaMode === 'estimate' ? (
                  <span className="u-label" id="shaft-aoa-label">Attack angle</span>
                ) : (
                  <label className="u-label" htmlFor="shaft-aoa">Attack angle (°)</label>
                )}
                <ModeSwitch mode={aoaMode} onChange={setAoaMode} exactLabel="Enter the exact angle" />
              </div>
              {aoaMode === 'estimate' ? (
                <Pills
                  labelledBy="shaft-aoa-label"
                  options={AOA_OPTIONS.map((o) => ({ label: o, value: o }))}
                  value={atkDesc}
                  onChange={setAtkDesc}
                />
              ) : (
                <>
                  <input
                    id="shaft-aoa" type="number" step="0.1" className="form-input" placeholder="e.g. -2.5"
                    value={aoaDeg} onChange={(e) => setAoaDeg(e.target.value)}
                  />
                  <div className="form-hint">Negative is hitting down on the ball, positive is hitting up.</div>
                </>
              )}
            </div>

            {/* Spin — estimate or exact, per field */}
            <div className="u-field">
              <div className="u-labelrow">
                {spinMode === 'estimate' ? (
                  <span className="u-label" id="shaft-spin-label">Ball flight and spin</span>
                ) : (
                  <label className="u-label" htmlFor="shaft-spin">Backspin (rpm)</label>
                )}
                <ModeSwitch mode={spinMode} onChange={setSpinMode} exactLabel="Enter the exact rpm" />
              </div>
              {spinMode === 'estimate' ? (
                <Pills
                  labelledBy="shaft-spin-label"
                  options={[
                    { value: 'high', label: 'Spins up / balloons' },
                    { value: 'ok', label: 'About right' },
                    { value: 'low', label: 'Knuckles / falls out of the air' },
                  ]}
                  value={spinCategory}
                  onChange={(v) => setSpinCategory(v as typeof spinCategory)}
                />
              ) : (
                <input
                  id="shaft-spin" type="number" className="form-input" placeholder="e.g. 2600"
                  value={spinRpm} onChange={(e) => setSpinRpm(e.target.value)}
                />
              )}
            </div>
          </section>

          <section className="u-group">
            <h2 className="u-eyebrow">What you want from the shaft</h2>
            <div className="u-field">
              <span className="u-label" id="shaft-launch-goal">Launch goal</span>
              <Pills
                labelledBy="shaft-launch-goal"
                options={[
                  { label: 'Bring it down', value: 'lower' },
                  { label: 'Keep my window', value: 'keep' },
                  { label: 'Help it up', value: 'higher' },
                ]}
                value={launchGoal}
                onChange={(v) => setLaunchGoal(v as typeof launchGoal)}
              />
            </div>
            <div className="u-field">
              <span className="u-label" id="shaft-spin-goal">Spin goal</span>
              <Pills
                labelledBy="shaft-spin-goal"
                options={[
                  { label: 'Less spin', value: 'lower' },
                  { label: 'Keep it', value: 'keep' },
                  { label: 'More / hold', value: 'higher' },
                ]}
                value={spinGoal}
                onChange={(v) => setSpinGoal(v as typeof spinGoal)}
              />
            </div>
            <div className="u-field">
              <span className="u-label" id="shaft-feel">Feel preference</span>
              <Pills
                labelledBy="shaft-feel"
                options={[
                  { label: 'Smooth / lively', value: 'smooth' },
                  { label: 'No preference', value: 'neutral' },
                  { label: 'Stout / stable', value: 'stout' },
                ]}
                value={feel}
                onChange={(v) => setFeel(v as typeof feel)}
              />
            </div>
            <div className="u-field">
              <span className="u-label" id="shaft-priority">Distance or accuracy</span>
              <Pills
                labelledBy="shaft-priority"
                options={[
                  { label: 'Distance', value: 'distance' },
                  { label: 'Balanced', value: 'balanced' },
                  { label: 'Accuracy', value: 'accuracy' },
                ]}
                value={priority}
                onChange={(v) => setPriority(v as typeof priority)}
              />
            </div>
          </section>

          <details className="u-more">
            <summary>
              Add detail to sharpen the fit{' '}
              <span>(optional: other launch numbers, your miss, conditions and current gear)</span>
            </summary>

            <div className="u-more-body">
              <div className="u-field">
                <span className="u-label">Other launch numbers (optional)</span>
                <div className="fit-fields">
                  <div className="fit-field">
                    <label htmlFor="shaft-launch">Launch angle (°)</label>
                    <input
                      id="shaft-launch" type="number" step="0.1"
                      value={launchAngle} onChange={(e) => setLaunchAngle(e.target.value)}
                    />
                  </div>
                  <div className="fit-field">
                    <label htmlFor="shaft-ball-speed">Ball speed (mph)</label>
                    <input
                      id="shaft-ball-speed" type="number"
                      value={ballSpeed} onChange={(e) => setBallSpeed(e.target.value)}
                    />
                  </div>
                  <div className="fit-field">
                    <label htmlFor="shaft-descent">Descent angle (°)</label>
                    <input
                      id="shaft-descent" type="number" step="0.1"
                      value={landing} onChange={(e) => setLanding(e.target.value)}
                    />
                  </div>
                  <div className="fit-field">
                    <label htmlFor="shaft-apex">Apex (ft)</label>
                    <input
                      id="shaft-apex" type="number"
                      value={apex} onChange={(e) => setApex(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="u-grid2">
                <div className="u-field">
                  <label className="u-label" htmlFor="shaft-miss">Typical bad shot (optional)</label>
                  <select
                    id="shaft-miss"
                    className="form-input"
                    value={shotShape}
                    onChange={(e) => setShotShape(e.target.value as typeof shotShape)}
                  >
                    <option value="">Skip</option>
                    <option value="straight">Pretty straight, small misses</option>
                    <option value="one-way">A consistent curve one way</option>
                    <option value="two-way">Two-way: misses both directions</option>
                  </select>
                </div>
                <div className="u-field">
                  <label className="u-label" htmlFor="shaft-conditions">Usual conditions (optional)</label>
                  <select
                    id="shaft-conditions"
                    className="form-input"
                    value={conditions}
                    onChange={(e) => setConditions(e.target.value as typeof conditions)}
                  >
                    <option value="">Skip</option>
                    <option value="calm">Calm / parkland</option>
                    <option value="windy">Windy / links / firm</option>
                    <option value="soft-cold">Soft or cold: need carry</option>
                    <option value="altitude">Altitude</option>
                  </select>
                </div>
              </div>

              <div className="u-field">
                <label className="u-label" htmlFor="shaft-current">Current shaft (optional)</label>
                <div className="u-grid2">
                  <select
                    id="shaft-current"
                    className="form-input"
                    value={currentShaftId}
                    onChange={(e) => {
                      setCurrentShaftId(e.target.value);
                      setCurrentWeightClass('');
                    }}
                  >
                    <option value="">I don&apos;t know / skip</option>
                    {families.map((f) => (
                      <option key={f.id} value={f.id}>{f.brand} {f.model}</option>
                    ))}
                  </select>
                  {currentFamily && (
                    <select
                      aria-label="Current shaft weight"
                      className="form-input"
                      value={currentWeightClass}
                      onChange={(e) => setCurrentWeightClass(e.target.value)}
                    >
                      <option value="">Weight…</option>
                      {currentFamily.weightClasses.map((wc) => (
                        <option key={wc.weightClass} value={wc.weightClass}>
                          {wc.weightG} g
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="form-hint">We score it on the same rules as every other shaft and show its place.</div>
              </div>

              <div className="u-field">
                <label className="u-label" htmlFor="shaft-head">Current driver head (optional)</label>
                <div className="u-grid2">
                  <select
                    id="shaft-head"
                    className="form-input"
                    value={currentHeadId}
                    onChange={(e) => {
                      setCurrentHeadId(e.target.value);
                      setCurrentLoftDeg('');
                    }}
                  >
                    <option value="">I don&apos;t know / skip</option>
                    {heads.map((h) => (
                      <option key={h.id} value={h.id}>{h.brand} {h.model}</option>
                    ))}
                  </select>
                  {currentHead && (
                    <select
                      aria-label="Current driver loft"
                      className="form-input"
                      value={currentLoftDeg}
                      onChange={(e) => setCurrentLoftDeg(e.target.value)}
                    >
                      <option value="">Loft…</option>
                      {currentHead.lofts.map((l) => (
                        <option key={l} value={l}>{l}°</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="form-hint">
                  {currentHead ? (
                    <>
                      The {currentHead.model}&rsquo;s own launch and spin character tempers the
                      pick{currentHead.adjustable ? ', and the result says when clicking the loft sleeve is a cheaper fix than a new shaft' : ''}.
                      {' '}This stays a shaft fit; for a full head and loft fit, use the{' '}
                      <Link href="/?mode=driver">driver fitter</Link>.
                    </>
                  ) : (
                    'Sharpens the pick; it does not turn this into a head fit.'
                  )}
                </div>
              </div>
            </div>
          </details>

          <ConsentCheckbox checked={consent} onChange={setConsent} />
          <div className="u-submit">
            <button type="button" className="fit-button fit-button-primary" disabled={!canSubmit} onClick={submit}>
              Run the shaft fit
            </button>
          </div>
          {!canSubmit && (
            <p className="fit-meta">
              {!speedOk
                ? 'Enter a driver swing speed between 50 and 140 mph to run the fit.'
                : 'Tick the agreement above to run the fit.'}
            </p>
          )}
        </div>
      )}

      <p className="fit-meta">
        Spotted a spec error? <a href="mailto:info@golferx.io">Tell us</a>.
      </p>
    </Root>
  );
}

/** Per-field Estimate ↔ Exact switch. Lets a user give a precise number
 *  for the dimensions they know and estimate the rest, in any combination. */
function ModeSwitch({
  mode,
  onChange,
  exactLabel,
}: {
  mode: 'estimate' | 'exact';
  onChange: (m: 'estimate' | 'exact') => void;
  exactLabel: string;
}) {
  return (
    <button
      type="button"
      className="u-exact"
      onClick={() => onChange(mode === 'estimate' ? 'exact' : 'estimate')}
    >
      {mode === 'estimate' ? exactLabel : 'Estimate instead'}
    </button>
  );
}

function numOrUndef(s: string): number | undefined {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

// ─── Results ────────────────────────────────────────────────────────────────

/** Where the engine's source lives: the repository once it is public, the
 *  method page until then (the same rule as the header's Source code link). */
function codeHref(file: string): string {
  return FEATURES.publicRepo ? `${REPO_URL}/blob/main/${file}` : '/method#open';
}

/** "A", "A and B", "A, B and C". */
function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Engine reasons are clauses; on the page each is a sentence. */
function sentence(s: string): string {
  const t = s.trim();
  return /[.!?)]$/.test(t) ? t : `${t}.`;
}

/** Points as they are, with a true minus sign for negatives. */
function pts(n: number): string {
  return n < 0 ? `−${Math.abs(n)}` : String(n);
}

function signedDeg(n: number): string {
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}°`;
}

function shaftName(f: Pick<ShaftFamily, 'brand' | 'model'>): string {
  return `${f.brand} ${f.model}`;
}

/** The Note column: plain words, never pills. */
function shaftNote(f: ShaftFamily): string {
  const parts: string[] = [];
  if (f.stockIn && f.stockIn.length > 0) {
    parts.push(`${f.isStock ? 'stock' : 'also stock'} in ${listJoin(f.stockIn)}`);
  }
  if (f.discontinued) parts.push('no longer made new');
  return parts.join(' · ');
}

/** The weight window as the engine wrote it into a reason ("…sits in your
 *  60–72g window for 108.2 mph with a moderate transition"). The window is the
 *  same for every shaft, so the first reason that states it is enough; when
 *  no reason states it, the page leaves the row out rather than compute it. */
function weightWindow(result: ShaftFitResult): string | undefined {
  const reasons = [
    ...result.picks.flatMap((p) => p.reasons),
    ...(result.currentAssessment?.reasons ?? []),
  ];
  for (const r of reasons) {
    const m = r.match(/your (\d+(?:\.\d+)?)–(\d+(?:\.\d+)?)g window for (\d+(?:\.\d+)?) mph with an? (\w+) transition/);
    if (m) return `${m[1]}–${m[2]} g · ${m[3]} mph, ${m[4]} transition`;
  }
  return undefined;
}

/** What the tip and profile were ranked for: the risk flag that says so
 *  ("ranked toward firmer-tip, lower-spin profiles…"), else the top pick's
 *  own tip rule. Nothing when neither mentions the tip. */
function tipRankedFor(result: ShaftFitResult): string | undefined {
  for (const f of result.riskFlags) {
    const m = f.match(/ranked toward ([^.(—]*\btips?\b[^.(—]*)/i);
    if (m) return `ranked toward ${m[1].trim()}`;
  }
  const own = result.picks[0]?.reasons.find((r) => /\btip\b/i.test(r));
  return own ? sentence(own) : undefined;
}

const RANK_COLUMNS: RankColumn[] = [
  { key: 'place', label: 'Place', num: true },
  { key: 'shaft', label: 'Shaft' },
  { key: 'weight', label: 'Weight', num: true },
  { key: 'torque', label: 'Torque', num: true },
  { key: 'launch', label: 'Launch' },
  { key: 'spin', label: 'Spin' },
  { key: 'note', label: 'Note', note: true },
  { key: 'points', label: 'Points', num: true, right: true },
];

function ShaftResults({
  result,
  asked,
  onFitAgain,
}: {
  result: ShaftFitResult;
  asked: Asked;
  onFitAgain: () => void;
}) {
  const top = result.picks[0];
  if (!top) {
    return (
      <>
        <h1 className="fit-title">Shaft fit</h1>
        <p className="fit-text">No shaft in the catalog could be scored for these numbers.</p>
        <div className="fit-row">
          <button type="button" className="fit-button" onClick={onFitAgain}>Fit again</button>
        </div>
      </>
    );
  }

  const current = result.currentAssessment;
  const isCurrent = (p: RankedShaft) =>
    !!current && current.family.id === p.family.id && current.weightClass.weightClass === p.weightClass.weightClass;
  const tied = top.place.endsWith('=');
  const topNote = shaftNote(top.family);
  const weightWin = weightWindow(result);
  const tipFor = tipRankedFor(result);

  // Tracked affiliate link — same builder the driver/bag tools use: 2nd
  // Swing's shaft page filtered to exactly this shaft (used copies only when
  // it's no longer made), or no link when 2nd Swing has no exact filter.
  const shop = getShopLinks(
    {
      brand: top.family.brand,
      model: top.family.model,
      line: top.family.model,
      usedOnly: !!top.family.discontinued,
      type: 'shaft',
    },
    top.flex,
    { productType: 'shaft', productId: top.family.id, rank: 1, rankLabel: 'pick' }
  )[0];

  const windowRows: string[][] = [];
  if (weightWin) windowRows.push(['weight', weightWin]);
  windowRows.push(['flex', top.flex]);
  if (tipFor) windowRows.push(['tip / profile', tipFor]);

  const rows: RankRow[] = result.picks.map((p) => {
    const note = [shaftNote(p.family), isCurrent(p) ? 'your current shaft' : ''].filter(Boolean).join(' · ');
    return {
      _key: `${p.family.id}-${p.weightClass.weightClass}`,
      _you: isCurrent(p),
      place: p.place,
      shaft: shaftName(p.family),
      weight: `${p.weightClass.weightG} g`,
      torque: p.weightClass.torque !== undefined ? `${p.weightClass.torque}°` : '—',
      launch: p.weightClass.launchChar ?? '—',
      spin: p.weightClass.spinChar ?? '—',
      note,
      points: pts(p.score),
    };
  });
  const anyTie = result.picks.some((p) => p.place.endsWith('='));

  // Answers left open that the engine scores, so they could still move a
  // tied shaft; the published-spec limit applies to every tie.
  const separators: string[] = [];
  if (asked.priority === 'balanced') {
    separators.push(
      'A distance or accuracy priority. Accuracy favors the heavier end of the window and lower torque; distance favors the lighter end and livelier, higher-torque profiles.'
    );
  }
  if (asked.feel === 'neutral') {
    separators.push('A feel preference. Stout favors counterbalanced builds; smooth favors a softer butt section.');
  }
  if (!asked.head) {
    separators.push('The head you play. Its launch and spin character changes how much a firm or soft tip counts.');
  }
  separators.push(
    'Measured bend profiles. The catalog holds the makers’ published specs only, so shafts with matching specs score the same.'
  );

  const asks: string[] = [];
  if (result.dataAsks.includes('attack-angle')) {
    asks.push(
      result.aoa.source === 'assumed'
        ? `Attack angle. The fit assumed ${signedDeg(result.aoa.degUsed)}, typical for your speed. A measured number from a launch-monitor report would replace it and sharpen the spin window.`
        : `Attack angle. ${signedDeg(result.aoa.degUsed)} is from your description. A measured number from a launch-monitor report would replace it and sharpen the spin window.`
    );
  }
  if (result.dataAsks.includes('spin-rate')) {
    asks.push(
      'Spin rate. The fit used your answer, about right. A measured rpm would be checked against the spin window for your attack angle.'
    );
  }

  const head = result.headContext;

  return (
    <>
      <h1 className="fit-title">Shaft fit</h1>

      <div>
        <Answer>
          <AnswerCell
            label="Shaft"
            value={`${shaftName(top.family)} ${top.weightClass.weightG} g, ${top.flex}`}
            list={
              tied
                ? top.tiedWith && top.tiedWith.length > 0
                  ? `Tied for first with ${listJoin(top.tiedWith)}.`
                  : 'Tied for first with other weights of this shaft line.'
                : undefined
            }
            meta={`${pts(top.score)} points · ${top.place} of ${result.fieldSize} weights${topNote ? ` · ${topNote}` : ''}`}
          />
          {shop && (
            <Disclosure>
              <a
                href={shop.url}
                target="_blank"
                rel="nofollow sponsored noopener"
                onClick={() => {
                  track('shaft_shop_clicked', { rank: 1, shaft_id: top.family.id });
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new Event('fitgolf:shop_clicked'));
                  }
                }}
              >
                {top.family.discontinued ? 'Used ones at' : 'View at'} {shop.retailerName}
              </a>
            </Disclosure>
          )}
        </Answer>
      </div>

      <section className="fit-section">
        <h2 className="fit-subheading">The window</h2>
        <SpecTable label="The window" rows={windowRows} />
        <p className="fit-meta">
          <a className="fit-ref" href={codeHref('src/lib/fittingEngine.ts')}>targetWeightWindow()</a>
          {' · '}
          <a className="fit-ref" href={codeHref('src/lib/fittingEngine.ts')}>getEffectiveFlex()</a>
          {' · '}
          <a className="fit-ref" href={codeHref('src/lib/shaftFitEngine.ts')}>runShaftFit()</a>
        </p>
      </section>

      <section className="fit-section">
        <h2 className="fit-subheading">Ranking</h2>
        <div className="fit-shaft-ranking">
          <RankTable label="Shaft ranking" columns={RANK_COLUMNS} rows={rows} />
        </div>
        <p className="fit-meta">
          The highest-scoring weight of {result.picks.length} shaft lines, the first three from
          different makers. Places are out of all {result.fieldSize} weights scored. Torque in
          degrees, from the makers&rsquo; published specs.
          {anyTie &&
            ' A place with = is shared: every weight at that place scored the same points, including weights not shown here. Within a tie the order is a shuffle seeded from your numbers, not brand or catalog position.'}
          {' '}Ranking is agnostic to brand, price and influence.
        </p>
      </section>

      {top.reasons.length > 0 && (
        <section className="fit-section">
          <h2 className="fit-subheading">Rules the top pick met</h2>
          <ul className="fit-reasons">
            {top.reasons.map((r, i) => (
              <li key={i}>{sentence(r)}</li>
            ))}
          </ul>
        </section>
      )}

      {result.riskFlags.length > 0 && (
        <section className="fit-section">
          <h2 className="fit-subheading">What we read from your numbers</h2>
          <ul className="fit-reasons">
            {result.riskFlags.map((f, i) => (
              <li key={i}>{sentence(f)}</li>
            ))}
          </ul>
        </section>
      )}

      {tied && (
        <section className="fit-section fit-shaft-rule">
          <h2 className="fit-subheading">What would separate the tied shafts</h2>
          <ul className="fit-reasons">
            {separators.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      )}

      {current && (
        <section className="fit-section">
          <h2 className="fit-subheading">Your current shaft</h2>
          <p className="fit-text">
            {shaftName(current.family)} {current.weightClass.weightG} g: {pts(current.score)} points,
            place {current.fieldRank} of {result.fieldSize}, scored on the same rules as every other shaft.
            {current.score < 0 && ' Negative points mean its specs push the wrong way for your numbers.'}
          </p>
          {current.reasons.length > 0 && (
            <ul className="fit-reasons">
              {current.reasons.map((r, i) => (
                <li key={i}>{sentence(r)}</li>
              ))}
            </ul>
          )}
          {result.picks.some((p) => !isCurrent(p)) && (
            <p className="fit-meta">
              Compare yours with{' '}
              {result.picks
                .filter((p) => !isCurrent(p))
                .map((p, i, arr) => (
                  <span key={`${p.family.id}-${p.weightClass.weightClass}`}>
                    <Link
                      href={`/shafts/compare?a=${current.family.id}&aw=${encodeURIComponent(current.weightClass.weightClass)}&b=${p.family.id}&bw=${encodeURIComponent(p.weightClass.weightClass)}`}
                    >
                      {shaftName(p.family)} {p.weightClass.weightG} g
                    </Link>
                    {i < arr.length - 1 ? ' · ' : ''}
                  </span>
                ))}
            </p>
          )}
        </section>
      )}

      {head && head.notes.length > 0 && (
        <section className="fit-section">
          <h2 className="fit-subheading">
            Your {head.model}{head.loftDeg !== undefined ? ` at ${head.loftDeg}°` : ''}: head and loft
          </h2>
          <ul className="fit-reasons">
            {head.notes.map((n, i) => (
              <li key={i}>{sentence(n)}</li>
            ))}
          </ul>
          {head.loftIsLikelyLever && (
            <p className="fit-text">
              This looks more like a loft change than a shaft change. Try the sleeve first, or run a
              full head and loft fit in the <Link href="/?mode=driver">driver fitter</Link>.
            </p>
          )}
        </section>
      )}

      {asks.length > 0 && (
        <section className="fit-section">
          <h2 className="fit-subheading">What would sharpen the fit</h2>
          <ul className="fit-reasons">
            {asks.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </section>
      )}

      <p className="fit-text">
        <Link
          href="/shafts/compare"
          onClick={() => track('shaft_comparator_opened', { source: 'results_footer' })}
        >
          Compare any two shafts side by side
        </Link>
      </p>

      <div className="fit-row">
        <button type="button" className="fit-button" onClick={onFitAgain}>
          Fit again
        </button>
      </div>
    </>
  );
}
