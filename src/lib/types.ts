// ─── Swing Profile ────────────────────────────────────────────────────────────
/** One currently-owned top-of-bag club. All fields optional — context for
 *  the current-vs-recommended write-up, never an engine input. */
export interface BagSlotGear {
  type?: string;      // e.g. '3-wood', 'Hybrid', '4-iron', 'Utility iron'
  loftDeg?: number;
  club?: string;      // exact model, e.g. 'TaylorMade Qi10'
  shaft?: string;     // exact shaft, e.g. 'Ventus Blue 6 S'
}

export interface SwingProfile {
  source: 'pdf' | 'manual';
  clubSpeedMph: number;
  ballSpeedMph?: number;
  smashFactor?: number;
  launchAngleDeg?: number;
  backspinRpm?: number;
  sidespinRpm?: number;
  sidespinDir?: 'L' | 'R' | '';
  attackAngleDeg?: number;
  clubPathDeg?: number;
  faceAngleDeg?: number;
  dexterity: 'Right Handed' | 'Left Handed';
  playerName?: string;
  speedDerived?: boolean;
  // Manual-input fields
  handicap?: string;
  goal?: string;
  missTendency?: string;
  launchChar?: string;
  spinChar?: string;
  attackAngleDesc?: string;
  tempo?: string;
  budget?: string;
  currentDriver?: string;           // Free-text current driver (e.g., "TaylorMade SIM2 Max")
  currentDriverId?: string;         // Head ID from heads.json if matched (e.g., "taylormade-qi4d-max")
  currentLoftDeg?: number;          // Current driver static loft
  currentShaft?: string;            // Free-text current shaft
  location?: string;
  // Extended launch monitor metrics (optional)
  carryDistanceYds?: number;
  apexHeightFt?: number;
  /** Measured descent (landing) angle — decides carry vs roll. */
  landingAngleDeg?: number;
  spinAxisDeg?: number;        // Positive = right tilt (fade/slice), negative = left (draw/hook)
  // Derived flags
  needsDrawBias: boolean;
  needsFadeBias?: boolean;       // True for hook / strong-draw misses
  /**
   * What the golfer wants to do with their shot shape — gates whether a
   * corrective bias is applied. 'straighten' (or undefined) applies the
   * corrective draw/fade bias for the detected miss; 'keep' suppresses it
   * and favours high-MOI + adjustable heads (for players who shape the ball
   * intentionally and want forgiveness, not correction); 'workable' favours
   * adjustable / workable heads for players who shape it both ways.
   */
  desiredShape?: 'straighten' | 'keep' | 'workable';
  /** OPTIONAL playing-conditions lever for carry vs roll. 'firm' (links/dry
   *  → favour rollout, slightly lower loft), 'soft' (wet/cold → favour carry,
   *  slightly higher loft), 'average'/undefined → no effect. Influence is
   *  deliberately TIGHT: ≤0.4° of loft, scaled to zero below 90 mph, and
   *  suppressed whenever a launch/spin correction already moved loft ≥1° — so
   *  it can never trump a primary fix. Collected by the unified intake. */
  conditions?: 'firm' | 'average' | 'soft';
  /** Bag-builder only: how the player intends to use the slot just below the
   *  driver — drives the mini-driver vs fairway-wood decision. */
  topSlotUse?: 'tee' | 'deck' | 'both';
  /** Bag-builder only: how the player prefers their longest-iron slot ("4-iron
   *  spot") to BEHAVE. Preference framing (not use case) — easier to answer.
   *   - 'forgiveness-first' → bias toward hybrid / high-loft wood
   *   - 'control-first'     → bias toward utility iron / long iron (gated by
   *                            speed; ignored at <85 mph where launch wins)
   *   - 'versatile'         → no override; engine uses speed + handicap rules
   *  Absent → treated as 'versatile' for backward compatibility. */
  longIronPreference?: 'forgiveness-first' | 'control-first' | 'versatile';
  /** Bag-builder only: player-reported carry distances. Every field optional;
   *  the engine estimates whatever isn't provided. See bagGapping.KnownCarries
   *  for field-by-field semantics. */
  knownCarries?: import('./bagGapping').KnownCarries;
  /** Bag-builder only: what the player CURRENTLY carries in their top-of-bag
   *  slots (type + loft, optionally exact club + shaft). CONTEXT ONLY — the
   *  bag engine does not consume this; it powers the current-vs-recommended
   *  write-up. Capturing it can never change a pick, so it can't reduce
   *  recommendation quality. */
  currentTopOfBag?: {
    belowDriver?: BagSlotGear;
    midWoodHybrid?: BagSlotGear;
    longIron?: BagSlotGear;
  };
  spinCategory: 'low' | 'ok' | 'high';
  /**
   * Preferred brand for the #1 head pick. When set to one of the
   * brands we recommend (TaylorMade, Callaway, Ping, Cobra, Titleist),
   * the engine surfaces the best-scoring head from that brand at the
   * top of the list and keeps positions #2 and #3 brand-agnostic.
   * "other" and "no_preference" both behave as no constraint —
   * "other" is tracked separately for analytics (which brands users
   * want us to add).
   */
  brandPreference?: 'no_preference' | 'other' | 'TaylorMade' | 'Callaway' | 'Ping' | 'Cobra' | 'Titleist' | string;
  /**
   * Whether the user wants stock or aftermarket shafts.
   *   no_preference → show both (default)
   *   stock         → show both (current behaviour)
   *   aftermarket   → suppress every stock-shaft surface (HeadCard
   *                   pill, expanded detail, share email block);
   *                   the aftermarket shaft section is unchanged.
   */
  shaftPreference?: 'no_preference' | 'stock' | 'aftermarket';
}

// ─── Connected-account context (e.g. The Grint) ──────────────────────────────
/**
 * Signals from a connected account that nudge — but never override — the
 * launch-monitor-driven scoring. The handicap is verified when TheGrint marks
 * it valid; round stats are the golfer's own logged rounds. Currently sourced from The Grint via
 * /api/grint/me; pass-through is opt-in (omit and the engine behaves
 * identically to the pre-Grint flow).
 */
export interface GrintSignals {
  /** Aggregate fairway-hit / OB / consistency signal */
  forgivenessHint: 'high' | 'medium' | 'neutral';
  /** Round-to-round score variance */
  consistency: 'erratic' | 'consistent' | 'unknown';
  /** Recent handicap-differential trend */
  trend: 'improving' | 'stable' | 'declining' | 'unknown';
  /**
   * Driving-difficulty signal. Sourced from per-hole scorecards when the
   * user tracks shots (par 4/5 scoring vs par 3), or from the manual
   * "where do your big numbers start?" question when they don't.
   * 'tee-game-weakness' nudges the engine toward forgiveness.
   */
  drivingDifficulty?: 'tee-game-weakness' | 'neutral' | 'unknown';
  /** Verified handicap index, raw decimal (for display + grounding) */
  handicapIndexRaw?: number | null;
  /** Pre-built single-paragraph context string for the Claude rationale prompt */
  rationaleSnippet?: string;
  /** Source label for telemetry / UI badging */
  source: 'thegrint';
}

// ─── Manual Intake Form ────────────────────────────────────────────────────────
export interface ManualInputs {
  speed: number;
  hcp: string;
  dex: string;
  goal: string;
  miss: string;
  /** 'straighten' | 'keep' | 'workable' — what to do with the shot shape. */
  desiredShape: string;
  launchChar: string;
  spinChar: string;
  atk: string;
  tempo: string;
  /** Preferred brand for the #1 head pick — replaces the prior `budget`
   *  field (removed 2026-05-13). Values are the brand name as it
   *  appears in heads.json, plus "no_preference" / "other". */
  brandPref: string;
  /** "no_preference" | "stock" | "aftermarket" — aftermarket hides
   *  every stock-shaft surface in the results + email. */
  shaftPref: string;
  location: string;
  currentDriver: string;
  currentDriverId: string;
  currentLoftDeg: string;
  currentShaft: string;
}

// ─── Fitting Data Types ────────────────────────────────────────────────────────
export interface HeadEntry {
  id: string;
  brand: string;
  model: string;
  /** Primary family (used for display + as the fallback when `families` is
   *  unset). */
  family: string;
  /** Optional multi-family membership for heads that genuinely span two
   *  categories (e.g. a forgiving-yet-versatile standard driver). When set,
   *  the engine credits the head's BEST-fitting family and waives the
   *  accessibility penalties of a "pure" category. Should include `family`. */
  families?: string[];
  loftOptions: number[];
  /** Handedness availability — an in-model attribute, never a separate head
   *  record. Absent means available in BOTH hands (the common case). Set
   *  hasLH:false (or hasRH:false) for a one-hand-only model; list
   *  loftsRhOnly/loftsLhOnly for individual lofts offered in one hand only
   *  (e.g. a RH-only 8°). */
  hasRH?: boolean;
  hasLH?: boolean;
  loftsRhOnly?: number[];
  loftsLhOnly?: number[];
  /** Adjustable hosel, with the loft range the brand publishes: ± degrees, or
   *  an uneven up/down range (Callaway OptiFit +2/−1, Titleist SureFit +1.5/−0.75). */
  adjustable: boolean;
  adjustRangeDeg?: number;
  adjustRange?: { up: number; down: number };
  adjustability: {
    system: string;
    weights: string;
    configurations: number | string[];
    hoselPositions?: number;
    hoselNote?: string;
  };
  cgProfile: string;
  headSizeCC: number;
  moiRating: string;
  spinChar: string;
  launchChar: string;
  drawBiasAvailable: boolean;
  drawBiasBuiltIn: boolean;
  forgivenessTier: number;
  speedMinMph: number;
  speedMaxMph: number;
  msrp: number;
  matrixFit: Record<string, string>;
  handicapFit: string[];
  loftRecommendationNotes: string;
  idealFor: string;
  notFor: string;
  techNotes?: string;
  pendingUpdate?: string;
  affiliateLinks?: { retailer: string; productUrl: string }[];
  /** Product image URL — relative path (e.g. "/heads/titleist-gts2.webp")
   *  or absolute. When absent the card renders a brand-initial placeholder. */
  imageUrl?: string;
  /** Accessible alt text. Defaults to "{brand} {model} driver" when absent. */
  imageAlt?: string;
}

export interface ShaftEntry {
  id: string;
  brand: string;
  model: string;
  /** Shared by the weights of one shaft line (the shaft tool groups them). */
  line?: string;
  status?: 'discontinued';
  /** Where the specs come from. */
  source?: string;
  family: string;
  weightG: number;
  flexOptions: string[];
  /** Fields a maker doesn't publish are left out of the catalog. */
  torque?: number;
  bendProfile?: string;
  launchChar?: string;
  spinChar?: string;
  tipStiffness?: string;
  kickPoint?: string;
  counterBalanced?: boolean;
  tempoFit: string[];
  speedMinMph: number;
  speedMaxMph: number;
  msrp?: number;
  msrpNote?: string;
  idealFor: string;
  notFor: string;
  techNotes?: string;
  affiliateLinks?: { retailer: string; productUrl: string }[];
  /** Product image URL — see HeadEntry.imageUrl. Optional; if absent the
   *  card renders a brand-initial placeholder. */
  imageUrl?: string;
  imageAlt?: string;
}

// ─── Top-of-bag club (fairway wood / hybrid / utility iron) ───────────────────
// Catalog for the standalone bag-builder fitter. Captures EVERY
// stock loft and the adjustability, because together they determine the
// effective loft range a head can cover — which decides, e.g., whether an
// adjustable 3-wood can be set up as a "4-wood" or a bonded head is locked to
// its stamped loft.
export interface ClubEntry {
  id: string;
  brand: string;
  model: string;
  year?: number;
  category: 'fairway-wood' | 'hybrid' | 'utility-iron';
  /** Sub-categorisation within the parent `category`:
   *   - 'mini-driver'  → a deep-faced, ~300cc+, tee-biased fairway wood
   *   - 'utility-wood' → bonded mid-loft wood that lives in the hybrid bag
   *     slot (e.g. Apex UW) — gapping & fit treat it as a hybrid */
  subType?: 'mini-driver' | 'utility-wood';
  /** Which carry-model family this club uses (see bagGapping.ts). */
  gappingFamily: 'wood' | 'hybrid' | 'iron';
  /** Fit-routing family, analogous to driver families. */
  family: 'low-spin' | 'versatile' | 'max-forgiveness' | 'draw-bias' | 'players';
  /** ALL stock lofts offered for this model, in degrees. */
  lofts: number[];
  /** True if the hosel is adjustable. A bonded/fixed head plays only its
   *  stamped loft; an adjustable head covers stamped ± adjustRangeDeg. */
  adjustable: boolean;
  /** ± degrees the adjustable hosel moves each stamped loft (e.g. 1.5 or 2).
   *  Omit/0 when bonded. */
  adjustRangeDeg?: number;
  /** An uneven hosel range, e.g. Titleist SureFit: up 1.5°, down 0.75°.
   *  When set it replaces adjustRangeDeg. */
  adjustRange?: { up: number; down: number };
  /** Stamped lofts that are bonded even though the model's other lofts are
   *  adjustable (e.g. Qi4D Max: 3W/5W adjustable, 7W/9W fixed). */
  fixedLofts?: number[];
  launchChar: 'low' | 'low-mid' | 'mid' | 'mid-high' | 'high';
  spinChar: 'low' | 'low-mid' | 'mid' | 'mid-high' | 'high';
  /** 1 (workable, demanding) … 5 (max forgiveness). */
  forgivenessTier: number;
  speedMinMph: number;
  speedMaxMph: number;
  drawBiasBuiltIn?: boolean;
  drawBiasAvailable?: boolean;
  msrp?: number;
  notes?: string;
  imageUrl?: string;
  imageAlt?: string;
}

export interface ClubCatalog {
  fairwayWoods: ClubEntry[];
  hybrids: ClubEntry[];
  utilityIrons: ClubEntry[];
}

// ─── Stock Shaft (included with head) ─────────────────────────────────────────
export interface StockShaftEntry {
  id: string;
  brand: string;
  oem: string;
  model: string;
  /** Shared by the weights of one shaft line; options show one per line. */
  line?: string;
  madeBy: string;
  source?: string;
  weightG: number;
  flexOptions: string[];
  torque?: number;

  // Launch/spin character (high-level). Left out when the maker doesn't rate it.
  launchChar?: 'low' | 'low-mid' | 'mid' | 'mid-high' | 'high';
  spinChar?: 'low' | 'low-mid' | 'mid' | 'mid-high' | 'high';

  // Advanced bend profile fields (fit-critical signals a real fitter uses)
  kickPoint?: 'low' | 'mid' | 'high';
  tipStiffness?: 'soft' | 'mid' | 'firm' | 'extra-firm';
  buttStiffness?: 'soft' | 'mid' | 'firm';
  trajectory?: 'penetrating' | 'mid' | 'high-boring' | 'towering';
  counterBalanced?: boolean;

  // Player-fit attributes
  tempoFit: string[];                    // ["smooth"], ["moderate","aggressive"], etc.
  attackAngleFit?: string[];             // ["neutral", "steep-down", "slight-up", etc.]
  speedMinMph: number;
  speedMaxMph: number;

  // Pairing
  compatibleHeads: string[];
  /**
   * premium  = no-cost premium stock shaft included with the head
   * upgrade  = no-upcharge alternative stock option
   * upcharge = a PAID upgrade (e.g. LA Golf, some Graphite Design) — NOT free.
   *            Excluded from the no-cost "stock shaft" surfaces by the engine.
   */
  stockTier: 'premium' | 'upgrade' | 'upcharge';
  msrp: number;
  msrpNote?: string;

  // Narrative
  idealFor: string;
  notFor?: string;
  techNotes?: string;

  affiliateLinks?: { retailer: string; productUrl: string }[];
}

// A head paired with its best-fit stock shaft
// stockShaft/stockFlex remain for backward compat (the primary pick)
// stockOptions holds the full ranked list (primary + alternates)
export interface StockShaftOption {
  shaft: StockShaftEntry;
  flex: string;
  score: number;
}

export interface HeadWithStock {
  head: HeadEntry;
  stockShaft: StockShaftEntry | null;
  stockFlex: string;
  stockOptions: StockShaftOption[];
}

// ─── Golf Ball ────────────────────────────────────────────────────────────────
export interface GolfBallEntry {
  id: string;
  brand: string;
  model: string;
  tier: 'tour' | 'premium';
  /** Our characterization: low (about 80 and under), mid (about 81–94),
   *  high (about 95 and up). Most makers don't publish a number, so the band
   *  is what the fitter scores on and what the UI shows. */
  compressionBand: 'low' | 'mid' | 'high';
  /** The manufacturer's published compression, only when it publishes one
   *  for the current model. Shown next to the band. */
  compressionPublished?: number;
  cover: string;
  layers: number;
  spinCharDriver: string;
  spinCharIrons: string;
  feel: string;
  speedMinMph: number;
  speedMaxMph: number;
  msrp: number;
  msrpNote?: string;
  idealFor: string;
  notFor: string;
  affiliateLinks?: { retailer: string; productUrl: string }[];
  /** Product image URL — see HeadEntry.imageUrl. Optional; if absent the
   *  card renders a brand-initial placeholder. */
  imageUrl?: string;
  imageAlt?: string;
}

// ─── Recommendation Output ─────────────────────────────────────────────────────
export interface Recommendation {
  speedBand: string;
  matrixKey: string;
  baseLoft: number;
  /** How attack angle was obtained for this fit — 'measured' (launch
   *  monitor), 'described' (guided-flow descriptor), or 'assumed'
   *  (population prior). Drives the results confidence panel. */
  aoa?: { degUsed: number; source: 'measured' | 'described' | 'assumed' };
  /** Data that would tighten the fit (e.g. 'attack-angle', 'spin-rate'). */
  dataAsks?: string[];
  topHeads: HeadEntry[];
  topHeadsWithStock: HeadWithStock[];
  /** Aftermarket upgrades: the shaft engine's top picks (shaftFitEngine.ts),
   *  the same engine and catalog as the shaft tool. */
  topShafts: ShaftEntry[];
  /** For each recommended head/shaft id, the other products that scored
   *  exactly the same ("Brand Model"). Ties are real: the engine can't tell
   *  these apart, and the page says so. */
  headTies?: Record<string, string[]>;
  shaftTies?: Record<string, string[]>;
  /** Place of each shown head/shaft, in display order: "1", "2", or a shared
   *  place like "1=" when picks scored the same. A shaft's place is in the
   *  whole field the shaft engine scored. */
  headPlaces?: string[];
  shaftPlaces?: string[];
  /** For each shown shaft id, the rules it met, in fitter language. */
  shaftReasons?: Record<string, string[]>;
  /** Points for each shown shaft, and how many aftermarket weights were scored. */
  shaftPoints?: Record<string, number>;
  shaftField?: number;
  /** Every head the engine scored, in its order, with shared places and the
   *  loft nearest the target. */
  headRanking?: { id: string; name: string; loft: number | null; score: number; place: string }[];
  /** Points for every ball scored. */
  ballPoints?: Record<string, number>;
  /** The shaft weight window (targetWeightWindow) and flex code for this player. */
  speedGuide: { weightMin: number; weightMax: number; flex: string } | null;
  needsDraw: boolean;
  spinCat: string;
  tempo: string;
  hcp: string;
  tourBalls: GolfBallEntry[];
  premiumBalls: GolfBallEntry[];
  generatedAt: string;
}

export interface HeadRationale {
  rank: number;
  whyHead: string;
  keyStrength: string;
  caution: string;
}

export interface ShaftRationale {
  rank: number;
  whyShaft: string;
  keyStrength: string;
  shaftHeadPairing: string;
}

export interface EducationTip {
  icon: string;
  title: string;
  body: string;
}

export interface Rationale {
  playerSummary: string;
  loftRationale: string;
  heads: HeadRationale[];
  shafts: ShaftRationale[];
  educationTips: EducationTip[];
}

// ─── API Request/Response types ────────────────────────────────────────────────
export interface ExtractRequest {
  pdfBase64: string;
}

export interface ExtractResponse {
  profile: SwingProfile;
  error?: string;
}

export interface RecommendRequest {
  profile: SwingProfile;
}

export interface RecommendResponse {
  recommendation: Recommendation;
  rationale: Rationale | null;
  error?: string;
}

// ─── Session (anonymous analytics) ────────────────────────────────────────────
export interface Session {
  id: string;
  timestamp: string;
  source: 'pdf' | 'manual' | null;
  swingData: SwingProfile | null;
  manualInputs: ManualInputs | null;
  recommendations: Recommendation | null;
  location: string | null;
  deviceType: 'mobile' | 'desktop';
  // Attribution + cohort — populated client-side from sessionStorage on
  // submit. All optional so older records remain valid.
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  referrer?: string | null;
  referrerDomain?: string | null;
  landingPath?: string | null;
  isReturning?: boolean;
  // Crowdsourcing — populated on submit. `cohortKey` groups "golfers like
  // you" (speed band × handicap × miss); `contributed` records that this
  // session is part of the shared model (consent covers it). Both optional
  // so older records remain valid.
  cohortKey?: string;
  contributed?: boolean;
}
