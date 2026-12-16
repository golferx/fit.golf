'use client';

import { useRef, useState } from 'react';
import ConsentCheckbox from '@/components/ConsentCheckbox';
import LmLinkInput from '@/components/LmLinkInput';
import { CSV_ACCEPT, isCsvFile, LmImportResult, useLmImport } from '@/components/LmImport';
import { useGrint, GrintConnect, GrintConnected, GrintLoading } from '@/components/GrintSource';
import { track } from '@/lib/analytics';
import { answered, draftValues, field, restoreDraft, saveDraft } from '@/lib/formDraft';
import { planBagPrefill, type GrintRow } from '@/lib/grintPanel';
import { classifySpin, estimateSpeedFromDistance } from '@/lib/fittingEngine';
import type { LMPrefill } from '@/lib/lmImport';
import type { KnownCarries } from '@/lib/bagGapping';
import type { SwingProfile } from '@/lib/types';

/**
 * The top-of-bag intake: one path, with a report upload, a TrackMan link or
 * The Grint filling in what they can, then the bag's own questions (how the
 * slot below the driver is used, the long-iron preference, known carries).
 *
 * It builds the same SwingProfile, field for field, that /api/bag-fit has
 * always taken. The one addition is an optional long-iron launch question
 * that defaults to 'ok', so it can only sharpen the long-iron rule.
 */

interface Props {
  onProfile: (p: SwingProfile) => void;
  error: string | null;
}

type Opt = { label: string; value: string };

function Pills({ options, value, onChange, labelledBy }: { options: Opt[]; value: string; onChange: (v: string) => void; labelledBy?: string }) {
  return (
    <div className="pref-pills" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`pref-pill${value === o.value ? ' active' : ''}`} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

type WideOpt = { value: string; label: string; hint: string };
function WidePills({ options, value, onChange, labelledBy }: { options: WideOpt[]; value: string; onChange: (v: string) => void; labelledBy?: string }) {
  return (
    <div className="pref-pills" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
          className={`pref-pill pref-pill-wide${value === o.value ? ' active' : ''}`} onClick={() => onChange(o.value)}>
          <strong>{o.label}</strong>
          <span className="pref-pill-hint">{o.hint}</span>
        </button>
      ))}
    </div>
  );
}

// Worded for the clubs the bag tool fits (below the driver).
const MISS: Opt[] = [
  { label: 'Straight, or no pattern', value: 'straight' },
  { label: 'Curves away (slice or push)', value: 'slice' },
  { label: 'Curves the other way (hook or pull)', value: 'hook' },
];
// How you strike fairway woods and hybrids → the wood-gate attack-angle
// shift. Values are the descriptors the engine's resolver already parses;
// the labels describe the strike off the turf, on the same scale.
const WOOD_STRIKE: Opt[] = [
  { label: 'Sweep it clean', value: 'Level / neutral' },
  { label: 'Brush the turf, small divot', value: 'Slightly down (−1° to −3°)' },
  { label: 'Take a divot (steeper)', value: 'Hit down steeply (−4° or more)' },
  { label: 'Not sure', value: 'Not sure' },
];
// How long irons launch → the low-spin rule for the long-iron slot (low
// launch → hybrid or high-loft wood instead of a long iron). Mapped to
// spinCategory ('low' is the only value the bag engine acts on).
const IRON_LAUNCH: Opt[] = [
  { label: 'Get up and hold', value: 'fine' },
  { label: 'Come out low and run', value: 'low-run' },
  { label: 'Hard to get up', value: 'cant' },
  { label: 'Not sure', value: 'unsure' },
];
function ironLaunchToSpin(v: string): 'low' | 'ok' {
  return v === 'low-run' || v === 'cant' ? 'low' : 'ok';
}
const TOP_SLOT: WideOpt[] = [
  { value: 'tee', label: 'Tee shots only', hint: 'A second tee club for when the driver stays in the bag' },
  { value: 'deck', label: 'Off the fairway', hint: 'Long approaches and second shots on par 5s' },
  { value: 'both', label: 'Tee and fairway', hint: 'Either, depending on the shot' },
];
const LONG_IRON: WideOpt[] = [
  { value: 'forgiveness-first', label: 'Forgiveness', hint: 'Easy launch, holds greens, helps from poor lies' },
  { value: 'versatile', label: 'Versatile (default)', hint: 'A balance of the two; the engine decides' },
  { value: 'control-first', label: 'Control', hint: 'A lower, more predictable flight' },
];

function numOrUndef(s: string): number | undefined {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

export default function UnifiedBagIntake({ onProfile, error }: Props) {
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [pdfFilled, setPdfFilled] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [grintRows, setGrintRows] = useState<GrintRow[]>([]);

  const [speedMode, setSpeedMode] = useState<'mph' | 'distance'>('mph');
  const [speed, setSpeed] = useState('');
  const [distance, setDistance] = useState('');
  const [tempo, setTempo] = useState('moderate');
  const [dex, setDex] = useState('Right Handed');
  const [hcp, setHcp] = useState('');

  const [topSlot, setTopSlot] = useState('');
  const [longIron, setLongIron] = useState('versatile');

  const [miss, setMiss] = useState('');
  const [woodStrike, setWoodStrike] = useState('Not sure');
  const [pdfAoA, setPdfAoA] = useState<number | undefined>(undefined);
  const [ironLaunch, setIronLaunch] = useState('unsure');

  // "What you play now": current top-of-bag gear. Carry values feed
  // knownCarries (the engine input, unchanged); type/loft/club/shaft are
  // context only (the comparison on the results page). Starts open.
  const [bagNowOpen, setBagNowOpen] = useState(true);
  const [exactOpen, setExactOpen] = useState(false);
  const [driverCarry, setDriverCarry] = useState('');
  const [belowType, setBelowType] = useState(''); const [belowLoft, setBelowLoft] = useState(''); const [belowCarry, setBelowCarry] = useState('');
  const [midType, setMidType] = useState(''); const [midLoft, setMidLoft] = useState(''); const [midCarry, setMidCarry] = useState('');
  const [longType, setLongType] = useState(''); const [longCarry, setLongCarry] = useState('');
  const [belowClub, setBelowClub] = useState(''); const [belowShaft, setBelowShaft] = useState('');
  const [midClub, setMidClub] = useState(''); const [midShaft, setMidShaft] = useState('');
  const [longClub, setLongClub] = useState(''); const [longShaft, setLongShaft] = useState('');

  const [zip, setZip] = useState('');
  const [consent, setConsent] = useState(false);

  // Every answer, by name: saved before leaving for The Grint and restored on
  // the way back (consent is not kept; it is ticked fresh).
  const draftFields = {
    speedMode: field(speedMode, setSpeedMode), speed: field(speed, setSpeed), distance: field(distance, setDistance),
    tempo: field(tempo, setTempo), dex: field(dex, setDex), hcp: field(hcp, setHcp),
    topSlot: field(topSlot, setTopSlot), longIron: field(longIron, setLongIron), miss: field(miss, setMiss),
    woodStrike: field(woodStrike, setWoodStrike), ironLaunch: field(ironLaunch, setIronLaunch),
    bagNowOpen: field(bagNowOpen, setBagNowOpen), exactOpen: field(exactOpen, setExactOpen),
    driverCarry: field(driverCarry, setDriverCarry),
    belowType: field(belowType, setBelowType), belowLoft: field(belowLoft, setBelowLoft), belowCarry: field(belowCarry, setBelowCarry),
    midType: field(midType, setMidType), midLoft: field(midLoft, setMidLoft), midCarry: field(midCarry, setMidCarry),
    longType: field(longType, setLongType), longCarry: field(longCarry, setLongCarry),
    belowClub: field(belowClub, setBelowClub), belowShaft: field(belowShaft, setBelowShaft),
    midClub: field(midClub, setMidClub), midShaft: field(midShaft, setMidShaft),
    longClub: field(longClub, setLongClub), longShaft: field(longShaft, setLongShaft),
    zip: field(zip, setZip),
  };

  const grint = useGrint({
    draftKey: 'bag',
    onRestore: (d) => {
      restoreDraft(draftFields, d);
      if (typeof d.pdfFilled === 'number') setPdfFilled(d.pdfFilled);
      if (typeof d.pdfAoA === 'number') setPdfAoA(d.pdfAoA);
    },
    onConnected: (me, d) => {
      // Answers already given (typed, or restored from the draft) are kept.
      const { fills, rows } = planBagPrefill(me.prefill!, answered(d, draftValues(draftFields)));
      if (fills.hcp) setHcp(fills.hcp);
      if (fills.dex) setDex(fills.dex);
      if (fills.driverCarry) setDriverCarry(fills.driverCarry);
      if (fills.belowCarry) setBelowCarry(fills.belowCarry);
      if (fills.midCarry) setMidCarry(fills.midCarry);
      if (fills.longType) setLongType(fills.longType);
      if (fills.longCarry) setLongCarry(fills.longCarry);
      if (fills.driverCarry || fills.belowCarry || fills.midCarry || fills.longType || fills.longCarry) setBagNowOpen(true);
      setGrintRows(rows);
      track('bagtest_grint_prefilled', { fields: Object.keys(fills).length });
    },
  });

  // Apply a pasted-link launch-monitor prefill. Mirrors the report mapping
  // (speed, low spin → iron launch, attack angle → wood-gate shift).
  function applyLm(p: LMPrefill) {
    let n = 0;
    if (typeof p.clubSpeedMph === 'number' && p.clubSpeedMph >= 50 && p.clubSpeedMph <= 140) { setSpeed(String(Math.round(p.clubSpeedMph))); setSpeedMode('mph'); n++; }
    if (typeof p.backspinRpm === 'number' && p.backspinRpm > 0) {
      const sc = classifySpin(p.backspinRpm, Math.round(p.clubSpeedMph ?? 0) || 100, typeof p.attackAngleDeg === 'number' ? p.attackAngleDeg : undefined);
      if (sc === 'low') { setIronLaunch('low-run'); n++; }
    }
    if (typeof p.attackAngleDeg === 'number') { setPdfAoA(p.attackAngleDeg); n++; }
    setPdfFilled(n);
  }

  // A Foresight CSV can hold several clubs, so it goes through the same import
  // and session picker as a TrackMan link instead of the PDF reader.
  const csv = useLmImport({ onApply: applyLm, tool: 'bag', consent });

  const UPLOAD_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
  async function handlePdf(file: File) {
    if (isCsvFile(file)) { setUploadMsg(null); await csv.run({ file }); return; }
    if (!UPLOAD_TYPES.includes(file.type)) { setUploadMsg('Upload a PDF, a screenshot (PNG, JPEG or WebP) or a Foresight CSV.'); return; }
    const isImg = file.type !== 'application/pdf';
    const maxMb = isImg ? 5 : 3;
    if (file.size > maxMb * 1024 * 1024) { setUploadMsg(isImg ? 'The image is over 5 MB. Upload a smaller one.' : 'The PDF is over 3 MB. Export a text-based report.'); return; }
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
      let n = 0;
      if (typeof p.clubSpeedMph === 'number' && p.clubSpeedMph >= 50 && p.clubSpeedMph <= 140) { setSpeed(String(Math.round(p.clubSpeedMph))); setSpeedMode('mph'); n++; }
      // Measured spin → long-iron launch signal ('low' is the only value the
      // bag engine acts on, so only that case is reflected).
      let sc = p.spinCategory as 'low' | 'ok' | 'high' | undefined;
      if (!sc && typeof p.backspinRpm === 'number' && p.backspinRpm > 0) sc = classifySpin(p.backspinRpm, Math.round(p.clubSpeedMph ?? 0) || 100, typeof p.attackAngleDeg === 'number' ? p.attackAngleDeg : undefined);
      if (sc === 'low') { setIronLaunch('low-run'); n++; }
      // Measured attack angle still feeds the wood-gate shift.
      if (typeof p.attackAngleDeg === 'number') { setPdfAoA(p.attackAngleDeg); n++; }
      setPdfFilled(n);
      setUploadMsg(n ? `Read ${n} value${n === 1 ? '' : 's'} from your report and filled ${n === 1 ? 'it' : 'them'} in below. Check and change anything.` : 'Read the report but found no usable numbers. Fill in what you know below.');
      track('bagtest_pdf_extract', { fields: n, kind: isImg ? 'image' : 'pdf' });
    } catch (err) {
      setUploadMsg(err instanceof Error ? err.message : 'Could not read the report.');
    } finally { setUploading(false); }
  }

  const speedReady = speedMode === 'mph' ? numOrUndef(speed) !== undefined : parseInt(distance, 10) > 0;
  const canSubmit = speedReady && hcp !== '' && topSlot !== '' && zip.trim() !== '' && consent;
  const missing = [
    !speedReady && (speedMode === 'mph' ? 'club speed' : 'driver distance'),
    hcp === '' && 'handicap',
    topSlot === '' && 'how you use the club below the driver',
    zip.trim() === '' && 'zip code',
    !consent && 'agreement to the Privacy Policy and Terms',
  ].filter(Boolean) as string[];

  function buildKnownCarries(): KnownCarries | undefined {
    const num = (s: string): number | undefined => {
      const n = parseFloat(s);
      return Number.isFinite(n) && n >= 80 && n <= 360 ? Math.round(n) : undefined;
    };
    const kc: KnownCarries = {
      driverCarryYds: num(driverCarry),
      topSlotCarryYds: num(belowCarry),
      midCarryYds: num(midCarry),
      longestIron: (longType || undefined) as KnownCarries['longestIron'],
      longestIronCarryYds: num(longCarry),
    };
    return Object.values(kc).some((v) => v !== undefined) ? kc : undefined;
  }

  /** Captured current gear: context only (the engine ignores it). */
  function buildCurrentBag(): SwingProfile['currentTopOfBag'] {
    const slot = (type: string, loft: string, club: string, shaft: string) => {
      const g = { type: type || undefined, loftDeg: numOrUndef(loft), club: club.trim() || undefined, shaft: shaft.trim() || undefined };
      return Object.values(g).some((v) => v !== undefined) ? g : undefined;
    };
    const below = slot(belowType, belowLoft, belowClub, belowShaft);
    const mid = slot(midType, midLoft, midClub, midShaft);
    const long = slot(longType, '', longClub, longShaft);
    return below || mid || long ? { belowDriver: below, midWoodHybrid: mid, longIron: long } : undefined;
  }

  function submit() {
    if (!canSubmit) return;
    const speedMph = speedMode === 'mph' ? (numOrUndef(speed) ?? 0) : estimateSpeedFromDistance(parseInt(distance, 10));
    const spinCategory: 'low' | 'ok' = ironLaunchToSpin(ironLaunch);
    const attackAngleDeg = pdfAoA;

    onProfile({
      source: pdfFilled !== null ? 'pdf' : 'manual',
      clubSpeedMph: speedMph,
      speedDerived: speedMode === 'distance',
      dexterity: dex as 'Right Handed' | 'Left Handed',
      handicap: hcp as SwingProfile['handicap'],
      tempo,
      spinCategory,
      topSlotUse: topSlot as 'tee' | 'deck' | 'both',
      longIronPreference: longIron as 'forgiveness-first' | 'control-first' | 'versatile',
      knownCarries: buildKnownCarries(),
      currentTopOfBag: buildCurrentBag(),
      attackAngleDeg,
      attackAngleDesc: attackAngleDeg === undefined && !woodStrike.includes('Not sure') ? woodStrike : undefined,
      needsDrawBias: miss === 'slice',
      needsFadeBias: miss === 'hook',
      desiredShape: miss === 'straight' || miss === '' ? 'straighten' : 'keep',
      location: zip || undefined,
      brandPreference: 'no_preference',
      shaftPreference: 'no_preference',
    });
  }

  return (
    <main className="fit-main">
      <h1 className="fit-title">Top-of-bag fit</h1>
      <p className="fit-lede">
        Fits the clubs below the driver: the club just below it, any club between that one and your irons, and
        your longest iron slot. A report, a TrackMan link or The Grint can fill some of this in for you.
      </p>

      {/* Where the numbers come from */}
      <div className="u-sources">
        {grint.status === 'connected' ? (
          <GrintConnected rows={grintRows} onDisconnect={() => grint.disconnect('bagtest')} />
        ) : grint.status === 'checking' && grint.cameBack ? (
          <GrintLoading />
        ) : (
          <GrintConnect
            returnTo="/?mode=bag"
            source="bagtest"
            onLeave={() => saveDraft('bag', { ...draftValues(draftFields), pdfFilled, pdfAoA })}
            error={grint.error}
          />
        )}
        <label className={`u-source${pdfFilled !== null ? ' is-on' : ''}`}>
          <input ref={fileRef} type="file" accept={`application/pdf,image/png,image/jpeg,image/webp,${CSV_ACCEPT}`} hidden disabled={uploading || csv.busy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handlePdf(f); }} />
          {uploading || csv.busy ? <span>Reading your report…</span> : pdfFilled !== null ? <span>Report read · {pdfFilled} filled</span> : (
            <span className="u-source-txt">
              <strong>Upload a launch-monitor report</strong>
              <span className="u-source-sub">PDF or screenshot from any launch monitor, or a CSV from the Foresight app. Fills in club speed, and attack angle and spin when the report has them</span>
            </span>
          )}
        </label>
      </div>
      {uploadMsg && <div className="u-msg" role="status">{uploadMsg}</div>}
      {(csv.msg || csv.sessions) && <div className="lm-link"><LmImportResult lm={csv} /></div>}
      <LmLinkInput onApply={applyLm} tool="bag" consent={consent} />

      {/* Your swing */}
      <section className="u-group">
        <h2 className="u-eyebrow">Your swing</h2>
        <div className="u-field">
          <div className="u-labelrow">
            <label className="u-label" htmlFor="bag-speed">
              {speedMode === 'mph' ? 'Driver club speed (mph)' : 'Driver distance, carry and roll (yds)'}
            </label>
            <button type="button" className="u-exact" onClick={() => setSpeedMode((m) => (m === 'mph' ? 'distance' : 'mph'))}>
              {speedMode === 'mph' ? 'Enter driver distance instead' : 'Enter club speed instead'}
            </button>
          </div>
          {speedMode === 'mph'
            ? <input id="bag-speed" type="number" inputMode="decimal" className="form-input" placeholder="e.g. 100" value={speed} min={50} max={140} onChange={(e) => setSpeed(e.target.value)} />
            : <input id="bag-speed" type="number" inputMode="numeric" className="form-input" placeholder="e.g. 250" value={distance} onChange={(e) => setDistance(e.target.value)} />}
        </div>
        <div className="u-grid2">
          <div className="u-field">
            <label className="u-label" htmlFor="bag-hcp">Handicap</label>
            <select id="bag-hcp" className="form-input" value={hcp} onChange={(e) => setHcp(e.target.value)}>
              <option value="">Select…</option>
              <option value="scratch_plus">Scratch or better</option>
              <option value="low_1to7">1–7</option>
              <option value="mid_8to14">8–14</option>
              <option value="highMid_15to20">15–20</option>
              <option value="high_21plus">21+</option>
            </select>
          </div>
          <div className="u-field">
            <label className="u-label" htmlFor="bag-tempo">Tempo</label>
            <select id="bag-tempo" className="form-input" value={tempo} onChange={(e) => setTempo(e.target.value)}>
              <option value="smooth">Smooth</option>
              <option value="moderate">Moderate</option>
              <option value="aggressive">Aggressive</option>
            </select>
          </div>
        </div>
      </section>

      {/* Your bag: the questions only this tool asks */}
      <section className="u-group">
        <h2 className="u-eyebrow">Your bag</h2>
        <div className="u-field">
          <span className="u-label" id="bag-q-top">The club just below your driver: how do you use it?</span>
          <WidePills options={TOP_SLOT} value={topSlot} onChange={setTopSlot} labelledBy="bag-q-top" />
        </div>
        <div className="u-field">
          <span className="u-label" id="bag-q-long">Your longest iron slot (the 4-iron spot): what matters more?</span>
          <WidePills options={LONG_IRON} value={longIron} onChange={setLongIron} labelledBy="bag-q-long" />
        </div>
      </section>

      {/* Your longer clubs: how the woods, hybrids and long irons behave */}
      <section className="u-group">
        <h2 className="u-eyebrow">Your longer clubs</h2>
        <div className="u-field">
          <span className="u-label" id="bag-q-miss">Your usual miss with the longer clubs</span>
          <Pills options={MISS} value={miss} onChange={setMiss} labelledBy="bag-q-miss" />
        </div>
        <div className="u-field">
          <span className="u-label" id="bag-q-strike">How you strike your fairway woods and hybrids</span>
          {pdfAoA !== undefined ? (
            <div className="form-hint">Using the attack angle from your report ({pdfAoA > 0 ? '+' : ''}{pdfAoA}°).</div>
          ) : (
            <Pills options={WOOD_STRIKE} value={woodStrike} onChange={setWoodStrike} labelledBy="bag-q-strike" />
          )}
        </div>
        <div className="u-field">
          <span className="u-label" id="bag-q-launch">How your long irons launch</span>
          <Pills options={IRON_LAUNCH} value={ironLaunch} onChange={setIronLaunch} labelledBy="bag-q-launch" />
        </div>
      </section>

      {/* What you play now. Carries feed the engine; type, loft, club and
          shaft are context for the comparison on the results page. */}
      <details className="u-more" open={bagNowOpen} onToggle={(e) => setBagNowOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>What you play now <span>(optional)</span></summary>
        <div className="u-more-body">
          <p className="fit-meta">
            What is in the top of your bag today? Every field is optional. Even one or two carries replace the
            engine&rsquo;s estimates in the gapping.
          </p>

          <div className="u-field fit-bag-narrow">
            <label className="u-label" htmlFor="bag-driver-carry">Driver carry (yds)</label>
            <input id="bag-driver-carry" type="number" inputMode="numeric" className="form-input" placeholder="e.g. 230" value={driverCarry} onChange={(e) => setDriverCarry(e.target.value)} />
          </div>

          <div className="u-field">
            <span className="u-label" id="bag-now-below">The club below your driver: type, loft (°), carry (yds)</span>
            <div className="u-bag-slot" role="group" aria-labelledby="bag-now-below">
              <select className="form-input" aria-label="Club type" value={belowType} onChange={(e) => setBelowType(e.target.value)}>
                <option value="">Club type…</option>
                {['3-wood', '5-wood', '7-wood', 'Mini-driver'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input type="number" step="0.5" inputMode="decimal" className="form-input" aria-label="Loft (°)" placeholder="Loft °" value={belowLoft} onChange={(e) => setBelowLoft(e.target.value)} />
              <input type="number" inputMode="numeric" className="form-input" aria-label="Carry (yds)" placeholder="Carry yds" value={belowCarry} onChange={(e) => setBelowCarry(e.target.value)} />
            </div>
          </div>

          <div className="u-field">
            <span className="u-label" id="bag-now-mid">Mid wood or hybrid: type, loft (°), carry (yds)</span>
            <div className="u-bag-slot" role="group" aria-labelledby="bag-now-mid">
              <select className="form-input" aria-label="Club type" value={midType} onChange={(e) => setMidType(e.target.value)}>
                <option value="">Club type…</option>
                {['Hybrid', '5-wood', '7-wood', '9-wood'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input type="number" step="0.5" inputMode="decimal" className="form-input" aria-label="Loft (°)" placeholder="Loft °" value={midLoft} onChange={(e) => setMidLoft(e.target.value)} />
              <input type="number" inputMode="numeric" className="form-input" aria-label="Carry (yds)" placeholder="Carry yds" value={midCarry} onChange={(e) => setMidCarry(e.target.value)} />
            </div>
          </div>

          <div className="u-field">
            <span className="u-label" id="bag-now-long">Longest iron: which iron, carry (yds)</span>
            <div className="u-bag-slot u-bag-slot-2" role="group" aria-labelledby="bag-now-long">
              <select className="form-input" aria-label="Which iron" value={longType} onChange={(e) => setLongType(e.target.value)}>
                <option value="">Which iron…</option>
                {['3-iron', '4-iron', '5-iron', '6-iron', '7-iron'].map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input type="number" inputMode="numeric" className="form-input" aria-label="Carry (yds)" placeholder="Carry yds" value={longCarry} onChange={(e) => setLongCarry(e.target.value)} />
            </div>
          </div>

          <details className="u-more" open={exactOpen} onToggle={(e) => setExactOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary>Add the exact club and shaft models <span>(optional)</span></summary>
            <div className="u-more-body">
              {[
                { id: 'below', l: 'The club below your driver', club: belowClub, sc: setBelowClub, sh: belowShaft, ss: setBelowShaft },
                { id: 'mid', l: 'Mid wood or hybrid', club: midClub, sc: setMidClub, sh: midShaft, ss: setMidShaft },
                { id: 'long', l: 'Longest iron', club: longClub, sc: setLongClub, sh: longShaft, ss: setLongShaft },
              ].map((r) => (
                <div className="u-field" key={r.l}>
                  <span className="u-label" id={`bag-exact-${r.id}`}>{r.l}</span>
                  <div className="u-grid2" role="group" aria-labelledby={`bag-exact-${r.id}`}>
                    <input type="text" className="form-input" aria-label="Club model" placeholder="Club, e.g. Qi10 3-wood" value={r.club} onChange={(e) => r.sc(e.target.value)} />
                    <input type="text" className="form-input" aria-label="Shaft model" placeholder="Shaft, e.g. Ventus Blue 6 S" value={r.sh} onChange={(e) => r.ss(e.target.value)} />
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      </details>

      {/* Location, hand and consent */}
      <section className="u-group">
        <div className="u-grid2">
          <div className="u-field">
            <label className="u-label" htmlFor="bag-zip">Zip code</label>
            <input id="bag-zip" type="text" autoComplete="postal-code" className="form-input" placeholder="e.g. 90210" value={zip} maxLength={10} onChange={(e) => setZip(e.target.value)} />
          </div>
          <div className="u-field">
            <label className="u-label" htmlFor="bag-dex">Hand</label>
            <select id="bag-dex" className="form-input" value={dex} onChange={(e) => setDex(e.target.value)}>
              <option value="Right Handed">Right-handed</option>
              <option value="Left Handed">Left-handed</option>
            </select>
          </div>
        </div>
        <ConsentCheckbox checked={consent} onChange={setConsent} />
      </section>

      {error && <p className="fit-error" role="alert">{error}</p>}

      <div className="fit-stack">
        <div className="fit-row">
          <button type="button" className="fit-button fit-button-primary" disabled={!canSubmit} onClick={submit}>
            Run the bag fit
          </button>
        </div>
        {!canSubmit && missing.length > 0 && (
          <p className="fit-meta">Still needed: {missing.join(', ')}.</p>
        )}
      </div>
    </main>
  );
}
