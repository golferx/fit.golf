'use client';

import { useRef, useState } from 'react';
import ConsentCheckbox from '@/components/ConsentCheckbox';
import CurrentSetup from '@/components/CurrentSetup';
import PreferenceQuestions from '@/components/PreferenceQuestions';
import LmLinkInput from '@/components/LmLinkInput';
import { CSV_ACCEPT, isCsvFile, LmImportResult, useLmImport } from '@/components/LmImport';
import { useGrint, GrintConnect, GrintConnected, GrintLoading } from '@/components/GrintSource';
import { track } from '@/lib/analytics';
import { answered, draftValues, field, restoreDraft, saveDraft } from '@/lib/formDraft';
import { planDriverPrefill, roundEffect, roundStats, type GrintRow } from '@/lib/grintPanel';
import type { LMPrefill } from '@/lib/lmImport';
import {
  parseAttackAngle,
  parseSpinChar,
  classifySpin,
  estimateSpeedFromDistance,
} from '@/lib/fittingEngine';
import type { SwingProfile, GrintSignals } from '@/lib/types';
import type { DriverEntry } from '@/components/DriverStart';

/**
 * The driver intake: one form, grouped questions, each delivery number as an
 * exact value or an estimate. `entry` is the start screen's choice: a report
 * upload or a TrackMan link shows that import first; by hand starts on exact
 * numbers; questions start on estimates.
 *
 * Displayed pill labels are short; stored VALUES keep the keywords the engine
 * parsers match (parseAttackAngle / parseSpinChar / miss → bias).
 */

interface Props {
  entry: DriverEntry;
  /** grintSignals: the connected account's round stats, for the ranking nudge. */
  onProfile: (p: SwingProfile, grintSignals?: GrintSignals) => void;
  onBack: () => void;
  error: string | null;
}

type Opt = { label: string; value: string };

function Pills({ options, value, onChange }: { options: Opt[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="pref-pills" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`pref-pill${value === o.value ? ' active' : ''}`} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const AOA: Opt[] = [
  { label: 'Down, steep', value: 'Hit down steeply (−4° or more)' },
  { label: 'Slightly down', value: 'Slightly down (−1° to −3°)' },
  { label: 'Level', value: 'Level / neutral' },
  { label: 'Slightly up', value: 'Slightly up (+1° to +3°)' },
  { label: 'Up, steep', value: 'Strong upswing (+4° or more)' },
  { label: 'Not sure', value: 'Not sure' },
];
const SPIN: Opt[] = [
  { label: 'High — hangs', value: 'High spin — ball hangs and drops' },
  { label: 'About right', value: 'About right' },
  { label: 'Low — knuckles', value: 'Low spin — knuckle-balls' },
  { label: 'Not sure', value: 'Not sure' },
];
const LAUNCH: Opt[] = [
  { label: 'Too low', value: "Too low — ball doesn't get up" },
  { label: 'About right', value: 'About right' },
  { label: 'Too high', value: 'Too high — balloons' },
  { label: 'Not sure', value: 'Not sure' },
];
const MISS: Opt[] = [
  { label: 'Straight / draw', value: 'Straight / slight draw' },
  { label: 'Fade / slice', value: 'Fade / slight slice' },
  { label: 'Hook', value: 'Strong hook' },
  { label: 'Big slice', value: 'Big slice / banana' },
  { label: 'Varies', value: 'Inconsistent / varies' },
];
const SHAPE: Opt[] = [
  { label: 'Straighten it', value: 'straighten' },
  { label: 'Keep shape, add forgiveness', value: 'keep' },
  { label: 'Work it both ways', value: 'workable' },
];
const GOAL: Opt[] = [
  { label: 'Max distance', value: 'Maximum distance' },
  { label: 'Distance + accuracy', value: 'Balance of distance & accuracy' },
  { label: 'Accuracy first', value: 'More fairways — accuracy first' },
];
const COND: Opt[] = [
  { label: 'Firm / links / dry', value: 'firm' },
  { label: 'Average', value: 'average' },
  { label: 'Soft / wet / cold', value: 'soft' },
];

function numOrUndef(s: string): number | undefined {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

export default function UnifiedDriverIntake({ entry, onProfile, onBack, error }: Props) {
  const startExact = entry !== 'questions' ? 'exact' : 'estimate';
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [pdfFilled, setPdfFilled] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [grintRows, setGrintRows] = useState<GrintRow[]>([]);
  const [grintRounds, setGrintRounds] = useState<ReturnType<typeof roundStats>>(null);
  const [grintSignals, setGrintSignals] = useState<GrintSignals | undefined>(undefined);
  const [speedFromGrint, setSpeedFromGrint] = useState(false);

  const [speedMode, setSpeedMode] = useState<'mph' | 'distance'>('mph');
  const [speed, setSpeed] = useState('');
  const [distance, setDistance] = useState('');
  const [tempo, setTempo] = useState('');

  const [aoaMode, setAoaMode] = useState<'estimate' | 'exact'>(startExact);
  const [atk, setAtk] = useState('Not sure');
  const [aoaDeg, setAoaDeg] = useState('');
  const [spinMode, setSpinMode] = useState<'estimate' | 'exact'>(startExact);
  const [spinChar, setSpinChar] = useState('Not sure');
  const [spinRpm, setSpinRpm] = useState('');
  const [launchMode, setLaunchMode] = useState<'estimate' | 'exact'>(startExact);
  const [launchChar, setLaunchChar] = useState('Not sure');
  const [launchDeg, setLaunchDeg] = useState('');
  const [ballSpeed, setBallSpeed] = useState('');
  const [landing, setLanding] = useState('');
  const [apex, setApex] = useState('');

  const [hcp, setHcp] = useState('');
  const [dex, setDex] = useState('Right Handed');
  const [miss, setMiss] = useState('');
  const [shape, setShape] = useState('');
  const [goal, setGoal] = useState('');
  const [cond, setCond] = useState('');
  const [brandPref, setBrandPref] = useState('no_preference');
  const [shaftPref, setShaftPref] = useState('no_preference');

  const [curId, setCurId] = useState('');
  const [curFree, setCurFree] = useState('');
  const [curLoft, setCurLoft] = useState('');
  const [curShaft, setCurShaft] = useState('');

  const [zip, setZip] = useState('');
  const [consent, setConsent] = useState(false);

  // Every answer, by name: saved before leaving for The Grint and restored on
  // the way back (consent is not kept; it is ticked fresh).
  const draftFields = {
    speedMode: field(speedMode, setSpeedMode), speed: field(speed, setSpeed), distance: field(distance, setDistance),
    tempo: field(tempo, setTempo), aoaMode: field(aoaMode, setAoaMode), atk: field(atk, setAtk), aoaDeg: field(aoaDeg, setAoaDeg),
    spinMode: field(spinMode, setSpinMode), spinChar: field(spinChar, setSpinChar), spinRpm: field(spinRpm, setSpinRpm),
    launchMode: field(launchMode, setLaunchMode), launchChar: field(launchChar, setLaunchChar), launchDeg: field(launchDeg, setLaunchDeg),
    ballSpeed: field(ballSpeed, setBallSpeed), landing: field(landing, setLanding), apex: field(apex, setApex),
    hcp: field(hcp, setHcp), dex: field(dex, setDex), miss: field(miss, setMiss), shape: field(shape, setShape), goal: field(goal, setGoal),
    cond: field(cond, setCond), brandPref: field(brandPref, setBrandPref), shaftPref: field(shaftPref, setShaftPref),
    curId: field(curId, setCurId), curFree: field(curFree, setCurFree), curLoft: field(curLoft, setCurLoft), curShaft: field(curShaft, setCurShaft),
    zip: field(zip, setZip),
  };

  const grint = useGrint({
    draftKey: 'driver',
    onRestore: (d) => {
      restoreDraft(draftFields, d);
      if (typeof d.pdfFilled === 'number') setPdfFilled(d.pdfFilled);
    },
    onConnected: (me, d) => {
      const p = me.prefill!;
      // Answers already given (typed, or restored from the draft) are kept.
      const { fills, rows } = planDriverPrefill(p, answered(d, draftValues(draftFields)));
      if (fills.speed) { setSpeed(fills.speed); setSpeedMode('mph'); setSpeedFromGrint(true); }
      if (fills.hcp) setHcp(fills.hcp);
      if (fills.dex) setDex(fills.dex);
      if (fills.curId) setCurId(fills.curId);
      if (fills.curLoft) setCurLoft(fills.curLoft);
      if (fills.curShaft) setCurShaft(fills.curShaft);
      setGrintRows(rows);
      setGrintRounds(roundStats(p));
      setGrintSignals(me.grintSignals);
      track('drivertest_grint_prefilled', { fields: Object.keys(fills).length });
    },
  });

  // Map a launch-monitor profile (PDF extract OR pasted-link prefill — identical
  // field names) onto the intake fields. Returns how many fields were filled.
  function fillFromProfile(p: {
    clubSpeedMph?: number | null; attackAngleDeg?: number | null; backspinRpm?: number | null;
    launchAngleDeg?: number | null; ballSpeedMph?: number | null;
    landingAngleDeg?: number | null; apexFt?: number | null; apexHeightFt?: number | null;
  }): number {
    let n = 0;
    if (typeof p.clubSpeedMph === 'number' && p.clubSpeedMph > 0) { setSpeed(String(Math.round(p.clubSpeedMph))); setSpeedMode('mph'); setSpeedFromGrint(false); n++; }
    if (typeof p.attackAngleDeg === 'number') { setAoaDeg(String(p.attackAngleDeg)); setAoaMode('exact'); n++; }
    if (typeof p.backspinRpm === 'number' && p.backspinRpm > 0) { setSpinRpm(String(Math.round(p.backspinRpm))); setSpinMode('exact'); n++; }
    if (typeof p.launchAngleDeg === 'number' && p.launchAngleDeg > 0) { setLaunchDeg(String(p.launchAngleDeg)); setLaunchMode('exact'); n++; }
    if (typeof p.ballSpeedMph === 'number' && p.ballSpeedMph > 0) setBallSpeed(String(Math.round(p.ballSpeedMph)));
    if (typeof p.landingAngleDeg === 'number' && p.landingAngleDeg > 0) setLanding(String(p.landingAngleDeg));
    const apexFt = p.apexFt ?? p.apexHeightFt;
    if (typeof apexFt === 'number' && apexFt > 0) setApex(String(Math.round(apexFt)));
    return n;
  }

  function applyLm(p: LMPrefill) {
    setPdfFilled(fillFromProfile(p));
  }

  // A Foresight CSV can hold several clubs, so it goes through the same import
  // and session picker as a TrackMan link instead of the PDF reader.
  const csv = useLmImport({ onApply: applyLm, tool: 'driver', consent });

  const UPLOAD_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
  async function handlePdf(file: File) {
    if (isCsvFile(file)) { setUploadMsg(null); await csv.run({ file }); return; }
    if (!UPLOAD_TYPES.includes(file.type)) { setUploadMsg('Upload a PDF, a screenshot (PNG, JPEG, or WebP) or a Foresight CSV.'); return; }
    const isImg = file.type !== 'application/pdf';
    const maxMb = isImg ? 5 : 3;
    if (file.size > maxMb * 1024 * 1024) { setUploadMsg(isImg ? 'Image is too large — keep it under 5 MB.' : 'PDF is too large — export a text-based report.'); return; }
    setUploading(true); setUploadMsg(null);
    try {
      const b64 = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res((r.result as string).split(',')[1]);
        r.onerror = () => rej(new Error('read failed'));
        r.readAsDataURL(file);
      });
      const resp = await fetch('/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileBase64: b64, mediaType: file.type }) });
      const data = await resp.json();
      if (!resp.ok || data.error) throw new Error(data.error ?? 'Could not read the report.');
      const p = data.profile ?? {};
      const n = fillFromProfile(p);
      setPdfFilled(n);
      setUploadMsg(n ? `Read ${n} number${n === 1 ? '' : 's'} from your report and filled them in below. Check them before running.` : 'Read the report but found no launch numbers in it. Fill in what you know below.');
      track('drivertest_pdf_extract', { fields: n, kind: isImg ? 'image' : 'pdf' });
    } catch (err) {
      setUploadMsg(err instanceof Error ? err.message : 'Could not read the report.');
    } finally { setUploading(false); }
  }

  const speedReady = speedMode === 'mph' ? numOrUndef(speed) !== undefined : parseInt(distance, 10) > 0;
  const canSubmit = speedReady && hcp !== '' && miss !== '' && goal !== '' && zip.trim() !== '' && consent;

  function submit() {
    if (!canSubmit) return;
    const speedMph = speedMode === 'mph' ? (numOrUndef(speed) ?? 0) : estimateSpeedFromDistance(parseInt(distance, 10));
    const attackAngleDeg = aoaMode === 'exact' ? numOrUndef(aoaDeg) : (!atk.includes('Not sure') ? parseAttackAngle(atk) : undefined);
    const measuredRpm = spinMode === 'exact' ? numOrUndef(spinRpm) : undefined;
    const spinCategory = measuredRpm ? classifySpin(measuredRpm, speedMph, attackAngleDeg) : parseSpinChar(spinChar);
    const ml = miss.toLowerCase();
    const correctiveDraw = ml.includes('slice') || ml.includes('banana');
    const correctiveFade = ml.includes('hook');
    const ds = (shape || 'straighten') as 'straighten' | 'keep' | 'workable';
    const keepShape = ds === 'keep' || ds === 'workable';

    onProfile({
      source: pdfFilled !== null ? 'pdf' : 'manual',
      clubSpeedMph: speedMph,
      speedDerived: speedMode === 'distance' || speedFromGrint,
      dexterity: dex as 'Right Handed' | 'Left Handed',
      handicap: hcp,
      goal,
      missTendency: miss,
      desiredShape: ds,
      launchChar: launchMode === 'estimate' ? launchChar : '',
      spinChar: spinMode === 'estimate' ? spinChar : '',
      attackAngleDesc: aoaMode === 'estimate' ? atk : undefined,
      attackAngleDeg,
      backspinRpm: measuredRpm,
      launchAngleDeg: launchMode === 'exact' ? numOrUndef(launchDeg) : undefined,
      ballSpeedMph: numOrUndef(ballSpeed),
      landingAngleDeg: launchMode === 'exact' ? numOrUndef(landing) : undefined,
      apexHeightFt: launchMode === 'exact' ? numOrUndef(apex) : undefined,
      tempo,
      conditions: (cond as 'firm' | 'average' | 'soft') || undefined,
      brandPreference: brandPref || 'no_preference',
      shaftPreference: (shaftPref as 'no_preference' | 'stock' | 'aftermarket') || 'no_preference',
      currentDriverId: curId && curId !== 'other' ? curId : undefined,
      currentDriver: curId === 'other' ? curFree.trim() || undefined : undefined,
      currentLoftDeg: curLoft ? parseFloat(curLoft) : undefined,
      currentShaft: curShaft.trim() || undefined,
      location: zip,
      needsDrawBias: !keepShape && correctiveDraw,
      needsFadeBias: !keepShape && correctiveFade,
      spinCategory,
    }, grint.status === 'connected' ? grintSignals : undefined);
  }

  function delivery(label: string, mode: 'estimate' | 'exact', setMode: (m: 'estimate' | 'exact') => void, pills: Opt[], pv: string, onPv: (v: string) => void, exact: React.ReactNode) {
    return (
      <div className="u-field">
        <div className="u-labelrow">
          <span className="u-label">{label}</span>
          <button type="button" className="u-exact" onClick={() => setMode(mode === 'estimate' ? 'exact' : 'estimate')}>
            {mode === 'estimate' ? 'Enter the exact number' : 'Use an estimate instead'}
          </button>
        </div>
        {mode === 'estimate' ? <Pills options={pills} value={pv} onChange={onPv} /> : exact}
      </div>
    );
  }

  return (
    <div className="u-intake">
      {/* Where the numbers come from */}
      <div className="u-sources">
        {entry === 'report' && (
          <label className={`u-source${pdfFilled !== null ? ' is-on' : ''}`}>
            <input ref={fileRef} type="file" accept={`application/pdf,image/png,image/jpeg,image/webp,${CSV_ACCEPT}`} style={{ display: 'none' }} disabled={uploading || csv.busy}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handlePdf(f); }} />
            {uploading || csv.busy ? (
              <span>Reading your report …</span>
            ) : pdfFilled !== null ? (
              <span>Report read · {pdfFilled} numbers filled in below</span>
            ) : (
              <span className="u-source-txt">
                <strong>Choose your launch-monitor report</strong>
                <span className="u-source-sub">A PDF or a screenshot from any launch monitor, or a CSV from the Foresight app</span>
              </span>
            )}
          </label>
        )}
        {grint.status === 'connected' ? (
          <GrintConnected
            rows={grintRows}
            rounds={grintRounds}
            effect={grintSignals ? roundEffect(grintSignals) : undefined}
            onDisconnect={() => { grint.disconnect('drivertest'); setGrintSignals(undefined); }}
          />
        ) : grint.status === 'checking' && grint.cameBack ? (
          <GrintLoading />
        ) : (
          <GrintConnect
            returnTo={`/?mode=driver&entry=${entry}`}
            source="drivertest"
            onLeave={() => saveDraft('driver', { ...draftValues(draftFields), pdfFilled })}
            error={grint.error}
          />
        )}
      </div>
      {uploadMsg && <div className="u-msg">{uploadMsg}</div>}
      {(csv.msg || csv.sessions) && <div className="lm-link"><LmImportResult lm={csv} /></div>}
      {entry === 'link' && <LmLinkInput onApply={applyLm} tool="driver" consent={consent} />}

      {/* Your swing */}
      <section className="u-group">
        <p className="u-eyebrow">Your swing</p>
        <div className="u-field">
          <div className="u-labelrow">
            <span className="u-label">{speedMode === 'mph' ? 'Driver swing speed' : 'Driver distance'} <span>{speedMode === 'mph' ? '— mph' : '— carry + roll, yds'}</span></span>
            <button type="button" className="u-exact" onClick={() => setSpeedMode((m) => (m === 'mph' ? 'distance' : 'mph'))}>
              {speedMode === 'mph' ? "Don't know it?" : 'Enter speed instead'}
            </button>
          </div>
          {speedMode === 'mph' ? (
            <>
              <input type="number" className="form-input" placeholder="e.g. 98" value={speed} min={50} max={140}
                onChange={(e) => { setSpeed(e.target.value); setSpeedFromGrint(false); }} />
              {speedFromGrint && <div className="form-hint">Estimated from your driver distance in The Grint. Change it if you know your speed.</div>}
            </>
          ) : (
            <input type="number" className="form-input" placeholder="e.g. 250" value={distance} onChange={(e) => setDistance(e.target.value)} />
          )}
        </div>
        <div className="u-grid2">
          <div className="u-field">
            <span className="u-label">Tempo</span>
            <select className="form-input" value={tempo} onChange={(e) => setTempo(e.target.value)}>
              <option value="">Select…</option>
              <option value="smooth">Smooth</option>
              <option value="moderate">Moderate</option>
              <option value="aggressive">Aggressive</option>
            </select>
          </div>
          <div className="u-field">
            <span className="u-label">Handicap</span>
            <select className="form-input" value={hcp} onChange={(e) => setHcp(e.target.value)}>
              <option value="">Select…</option>
              <option value="scratch_plus">Scratch / +</option>
              <option value="low_1to7">1–7</option>
              <option value="mid_8to14">8–14</option>
              <option value="highMid_15to20">15–20</option>
              <option value="high_21plus">21+</option>
            </select>
          </div>
        </div>
      </section>

      {/* Ball flight */}
      <section className="u-group">
        <p className="u-eyebrow">Your ball flight</p>
        <div className="u-field">
          <span className="u-label">Typical shot</span>
          <Pills options={MISS} value={miss} onChange={setMiss} />
        </div>
        <div className="u-field">
          <span className="u-label">Your shape — fix it or keep it?</span>
          <Pills options={SHAPE} value={shape} onChange={setShape} />
          <div className="form-hint">A fade or draw you hit on purpose isn&rsquo;t a miss — keep it and we&rsquo;ll add forgiveness instead of fighting it.</div>
        </div>
        {delivery('Attack angle', aoaMode, setAoaMode, AOA, atk, setAtk,
          <input type="number" step="0.1" className="form-input" placeholder="e.g. -2.5  (− down, + up)" value={aoaDeg} onChange={(e) => setAoaDeg(e.target.value)} />)}
        {delivery('Spin', spinMode, setSpinMode, SPIN, spinChar, setSpinChar,
          <input type="number" className="form-input" placeholder="e.g. 2600  (backspin, rpm)" value={spinRpm} onChange={(e) => setSpinRpm(e.target.value)} />)}
        {delivery('Launch', launchMode, setLaunchMode, LAUNCH, launchChar, setLaunchChar,
          <div className="u-grid2">
            <input type="number" step="0.1" className="form-input" placeholder="Launch °" value={launchDeg} onChange={(e) => setLaunchDeg(e.target.value)} />
            <input type="number" className="form-input" placeholder="Ball speed mph (opt.)" value={ballSpeed} onChange={(e) => setBallSpeed(e.target.value)} />
            <input type="number" step="0.1" className="form-input" placeholder="Descent ° (opt.)" value={landing} onChange={(e) => setLanding(e.target.value)} />
            <input type="number" className="form-input" placeholder="Apex ft (opt.)" value={apex} onChange={(e) => setApex(e.target.value)} />
          </div>)}
      </section>

      {/* Goal */}
      <section className="u-group">
        <p className="u-eyebrow">Your priority</p>
        <div className="u-field">
          <span className="u-label">Distance vs accuracy</span>
          <Pills options={GOAL} value={goal} onChange={setGoal} />
        </div>
        <div className="u-field">
          <span className="u-label">Where you usually play <span>— optional</span></span>
          <Pills options={COND} value={cond} onChange={setCond} />
          <div className="form-hint">Firm courses reward rollout, soft/cold reward carry — we&rsquo;ll nudge loft slightly, or move the landing-angle window if your report has descent angle. It&rsquo;s a fine-tune only, never enough to override a real launch or spin fix.</div>
        </div>
      </section>

      {/* What you play now — permanent baseline: anchors the comparison and
          sharpens the recommendation, so it stays visible (not collapsed). */}
      <section className="u-group">
        <p className="u-eyebrow">What you play now</p>
        <CurrentSetup currentDriverId={curId} currentDriverFreeText={curFree} currentLoftDeg={curLoft} currentShaft={curShaft}
          onChange={(f) => {
            if (f.currentDriverId !== undefined) setCurId(f.currentDriverId);
            if (f.currentDriverFreeText !== undefined) setCurFree(f.currentDriverFreeText);
            if (f.currentLoftDeg !== undefined) setCurLoft(f.currentLoftDeg);
            if (f.currentShaft !== undefined) setCurShaft(f.currentShaft);
          }} variant="full" />
      </section>

      {/* Optional, collapsed */}
      <details className="u-more">
        <summary>Brand &amp; shaft preferences <span style={{ color: 'var(--ink-4)', fontWeight: 400 }}>— optional</span></summary>
        <div className="u-more-body">
          <PreferenceQuestions brandPref={brandPref} shaftPref={shaftPref} onBrandChange={setBrandPref} onShaftChange={setShaftPref} formName="drivertest" />
        </div>
      </details>

      {/* Gate */}
      <section className="u-group">
        <div className="u-grid2">
          <div className="u-field">
            <span className="u-label">Zip code</span>
            <input type="text" className="form-input" placeholder="e.g. 90210" value={zip} maxLength={10} onChange={(e) => setZip(e.target.value)} />
          </div>
          <div className="u-field">
            <span className="u-label">Dexterity</span>
            <select className="form-input" value={dex} onChange={(e) => setDex(e.target.value)}>
              <option value="Right Handed">Right Handed</option>
              <option value="Left Handed">Left Handed</option>
            </select>
          </div>
        </div>
        <ConsentCheckbox checked={consent} onChange={setConsent} />
      </section>

      {error && <div className="error-box"><p>{error}</p></div>}

      <div className="u-submit">
        <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={submit}>
          Run the fitting
        </button>
        <button type="button" className="btn" onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
