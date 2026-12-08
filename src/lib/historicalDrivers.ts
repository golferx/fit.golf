/**
 * Historical driver reference list — used in the "Current Driver"
 * autocomplete. Covers the past 4 years of major brand drivers
 * (2022-2025) plus the current 2026 lineup loaded separately from
 * heads.json.
 *
 * IDs prefixed with 'hist:' to distinguish from current catalog IDs.
 * These records do NOT participate in fitting recommendations —
 * they're only used as context (what the user is currently playing).
 */

export interface HistoricalDriver {
  id: string;        // 'hist:taylormade-qi10-max'
  brand: string;
  model: string;
  year: number;
}

export const HISTORICAL_DRIVERS: HistoricalDriver[] = [
  // ─── TaylorMade ─────────────────────────────────────────
  { id: 'hist:tm-qi35',          brand: 'TaylorMade', model: 'Qi35',           year: 2025 },
  { id: 'hist:tm-qi35-ls',       brand: 'TaylorMade', model: 'Qi35 LS',        year: 2025 },
  { id: 'hist:tm-qi35-max',      brand: 'TaylorMade', model: 'Qi35 Max',       year: 2025 },
  { id: 'hist:tm-qi35-max-lite', brand: 'TaylorMade', model: 'Qi35 Max Lite',  year: 2025 },
  { id: 'hist:tm-qi10',          brand: 'TaylorMade', model: 'Qi10',           year: 2024 },
  { id: 'hist:tm-qi10-ls',       brand: 'TaylorMade', model: 'Qi10 LS',        year: 2024 },
  { id: 'hist:tm-qi10-max',      brand: 'TaylorMade', model: 'Qi10 Max',       year: 2024 },
  { id: 'hist:tm-qi10-max-lite', brand: 'TaylorMade', model: 'Qi10 Max Lite',  year: 2024 },
  { id: 'hist:tm-stealth-2',     brand: 'TaylorMade', model: 'Stealth 2',      year: 2023 },
  { id: 'hist:tm-stealth-2-plus',brand: 'TaylorMade', model: 'Stealth 2 Plus', year: 2023 },
  { id: 'hist:tm-stealth-2-hd',  brand: 'TaylorMade', model: 'Stealth 2 HD',   year: 2023 },
  { id: 'hist:tm-stealth',       brand: 'TaylorMade', model: 'Stealth',        year: 2022 },
  { id: 'hist:tm-stealth-plus',  brand: 'TaylorMade', model: 'Stealth Plus',   year: 2022 },
  { id: 'hist:tm-stealth-hd',    brand: 'TaylorMade', model: 'Stealth HD',     year: 2022 },

  // ─── Callaway ───────────────────────────────────────────
  { id: 'hist:cw-elyte',           brand: 'Callaway', model: 'Elyte',                    year: 2025 },
  { id: 'hist:cw-elyte-td',        brand: 'Callaway', model: 'Elyte Triple Diamond',     year: 2025 },
  { id: 'hist:cw-elyte-x',         brand: 'Callaway', model: 'Elyte X',                  year: 2025 },
  { id: 'hist:cw-elyte-max-fast',  brand: 'Callaway', model: 'Elyte Max Fast',           year: 2025 },
  { id: 'hist:cw-paradym-ai-max',  brand: 'Callaway', model: 'Paradym Ai Smoke MAX',     year: 2024 },
  { id: 'hist:cw-paradym-ai-td',   brand: 'Callaway', model: 'Paradym Ai Smoke Triple Diamond', year: 2024 },
  { id: 'hist:cw-paradym-ai-d',    brand: 'Callaway', model: 'Paradym Ai Smoke MAX D',   year: 2024 },
  { id: 'hist:cw-paradym-ai-fast', brand: 'Callaway', model: 'Paradym Ai Smoke MAX Fast',year: 2024 },
  { id: 'hist:cw-paradym',         brand: 'Callaway', model: 'Paradym',                  year: 2023 },
  { id: 'hist:cw-paradym-x',       brand: 'Callaway', model: 'Paradym X',                year: 2023 },
  { id: 'hist:cw-paradym-td',      brand: 'Callaway', model: 'Paradym Triple Diamond',   year: 2023 },
  { id: 'hist:cw-rogue-st-max',    brand: 'Callaway', model: 'Rogue ST Max',             year: 2022 },
  { id: 'hist:cw-rogue-st-max-ls', brand: 'Callaway', model: 'Rogue ST Max LS',          year: 2022 },
  { id: 'hist:cw-rogue-st-max-d',  brand: 'Callaway', model: 'Rogue ST Max D',           year: 2022 },
  { id: 'hist:cw-rogue-st-td',     brand: 'Callaway', model: 'Rogue ST Triple Diamond',  year: 2022 },

  // ─── Ping ───────────────────────────────────────────────
  { id: 'hist:ping-g430-max-10k', brand: 'Ping', model: 'G430 Max 10K', year: 2024 },
  { id: 'hist:ping-g430-max',     brand: 'Ping', model: 'G430 Max',     year: 2023 },
  { id: 'hist:ping-g430-lst',     brand: 'Ping', model: 'G430 LST',     year: 2023 },
  { id: 'hist:ping-g430-sft',     brand: 'Ping', model: 'G430 SFT',     year: 2023 },
  { id: 'hist:ping-g430-hl',      brand: 'Ping', model: 'G430 HL',      year: 2023 },
  { id: 'hist:ping-g425-max',     brand: 'Ping', model: 'G425 Max',     year: 2022 },
  { id: 'hist:ping-g425-lst',     brand: 'Ping', model: 'G425 LST',     year: 2022 },
  { id: 'hist:ping-g425-sft',     brand: 'Ping', model: 'G425 SFT',     year: 2022 },

  // ─── Titleist ───────────────────────────────────────────
  // GTS2/GTS3/GTS4 (2026) and GT1 (still current) live in heads.json —
  // not duplicated here. GT2/GT3/GT4 are the 2024 generation, replaced
  // by GTS at retail in 2026 but still widely owned, so they're listed
  // below for the "currently playing" autocomplete.
  { id: 'hist:titleist-gt2',  brand: 'Titleist', model: 'GT2',  year: 2024 },
  { id: 'hist:titleist-gt3',  brand: 'Titleist', model: 'GT3',  year: 2024 },
  { id: 'hist:titleist-gt4',  brand: 'Titleist', model: 'GT4',  year: 2024 },
  { id: 'hist:titleist-tsr1', brand: 'Titleist', model: 'TSR1', year: 2023 },
  { id: 'hist:titleist-tsr2', brand: 'Titleist', model: 'TSR2', year: 2023 },
  { id: 'hist:titleist-tsr3', brand: 'Titleist', model: 'TSR3', year: 2023 },
  { id: 'hist:titleist-tsr4', brand: 'Titleist', model: 'TSR4', year: 2023 },
  { id: 'hist:titleist-tsi2', brand: 'Titleist', model: 'TSi2', year: 2022 },
  { id: 'hist:titleist-tsi3', brand: 'Titleist', model: 'TSi3', year: 2022 },
  { id: 'hist:titleist-tsi4', brand: 'Titleist', model: 'TSi4', year: 2022 },

  // ─── Cobra ──────────────────────────────────────────────
  { id: 'hist:cobra-ds-x',          brand: 'Cobra', model: 'DS-Adapt X',     year: 2025 },
  { id: 'hist:cobra-ds-ls',         brand: 'Cobra', model: 'DS-Adapt LS',    year: 2025 },
  { id: 'hist:cobra-ds-max-k',      brand: 'Cobra', model: 'DS-Adapt Max-K', year: 2025 },
  { id: 'hist:cobra-ds-max-d',      brand: 'Cobra', model: 'DS-Adapt Max-D', year: 2025 },
  { id: 'hist:cobra-darkspeed',     brand: 'Cobra', model: 'DARKSPEED',      year: 2024 },
  { id: 'hist:cobra-darkspeed-ls',  brand: 'Cobra', model: 'DARKSPEED LS',   year: 2024 },
  { id: 'hist:cobra-darkspeed-max', brand: 'Cobra', model: 'DARKSPEED MAX',  year: 2024 },
  { id: 'hist:cobra-darkspeed-x',   brand: 'Cobra', model: 'DARKSPEED X',    year: 2024 },
  { id: 'hist:cobra-aerojet',       brand: 'Cobra', model: 'AEROJET',        year: 2023 },
  { id: 'hist:cobra-aerojet-ls',    brand: 'Cobra', model: 'AEROJET LS',     year: 2023 },
  { id: 'hist:cobra-aerojet-max',   brand: 'Cobra', model: 'AEROJET MAX',    year: 2023 },
  { id: 'hist:cobra-ltdx',          brand: 'Cobra', model: 'LTDx',           year: 2022 },
  { id: 'hist:cobra-ltdx-ls',       brand: 'Cobra', model: 'LTDx LS',        year: 2022 },
  { id: 'hist:cobra-ltdx-max',      brand: 'Cobra', model: 'LTDx MAX',       year: 2022 },
];
