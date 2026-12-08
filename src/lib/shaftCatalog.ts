/**
 * The shaft tool's catalog, built from fit.golf's own data: the aftermarket
 * shafts in shafts.json, the OEM stock shafts in stockShafts.json, and the
 * driver heads in heads.json (current-driver context). Data licence:
 * LICENSE-DATA.md.
 *
 * The tool scores weight classes within shaft families. Each catalog entry is
 * one shaft at one weight; entries that share a `line` (the same shaft at
 * different weights, e.g. Ventus Black 6 and 7) form one family, so the tool
 * offers the line once at its best weight. Stock shafts are listed under their
 * maker (stockShafts.json `madeBy`), not the driver brand that ships them, and
 * a shaft several brands ship as stock appears once, with every brand in
 * `stockIn`. The driver fitter scores the same catalog with the same engine.
 */
import shaftsDb from './shafts.json';
import stockShaftsDb from './stockShafts.json';
import headsDb from './heads.json';

type Char = 'low' | 'low-mid' | 'mid' | 'mid-high' | 'high';
type Tempo = 'smooth' | 'moderate' | 'aggressive';

export interface ShaftWeightClass {
  /** Weight label used in URLs and the compare tool, e.g. "65". */
  weightClass: string;
  weightG: number;
  flexOptions: string[];
  torque?: number;
  launchChar?: Char;
  spinChar?: Char;
  tempoFit?: Tempo[];
  speedMinMph?: number;
  speedMaxMph?: number;
  msrp?: number;
  /** Stock data: soft | mid | firm | extra-firm. */
  tipStiffness?: string;
  buttStiffness?: string;
  kickPoint?: 'low' | 'mid' | 'high';
  counterBalanced?: boolean;
  /** Aftermarket data: the bend profile in words, e.g. "stiff tip, mid butt". */
  bendProfileDescription?: string;
  /** The catalog entry these specs come from (a shafts.json or stockShafts.json id). */
  sourceId: string;
  /** Sold as an aftermarket shaft (shafts.json), or only as stock in a head. */
  listing: 'aftermarket' | 'stock';
}

export interface ShaftFamily {
  id: string;
  brand: string;
  model: string;
  isStock: boolean;
  /** Driver brands that ship this shaft as stock. */
  stockIn?: string[];
  /** No longer made (still common second-hand, and as a current shaft). */
  discontinued?: boolean;
  imageUrl?: string;
  weightClasses: ShaftWeightClass[];
}

export interface CurrentHead {
  id: string;
  brand: string;
  model: string;
  lofts: number[];
  adjustable: boolean;
  launchChar?: Char;
  spinChar?: Char;
}

interface CatalogShaft {
  id: string;
  brand: string;
  model: string;
  /** Shared by the weights of one shaft line; becomes the family name. */
  line?: string;
  status?: 'discontinued';
  madeBy?: string;
  weightG: number;
  flexOptions: string[];
  torque?: number;
  launchChar?: string;
  spinChar?: string;
  tempoFit?: string[];
  speedMinMph?: number;
  speedMaxMph?: number;
  msrp?: number;
  bendProfile?: string;
  tipStiffness?: string;
  buttStiffness?: string;
  kickPoint?: string;
  counterBalanced?: boolean;
  imageUrl?: string;
}

/** The catalogs write the same in-between value two ways. */
function char(v: string | undefined): Char | undefined {
  if (v === 'mid-low') return 'low-mid';
  return ['low', 'low-mid', 'mid', 'mid-high', 'high'].includes(v ?? '') ? (v as Char) : undefined;
}

function toWeightClass(s: CatalogShaft, listing: ShaftWeightClass['listing']): ShaftWeightClass {
  return {
    weightClass: String(s.weightG),
    weightG: s.weightG,
    flexOptions: s.flexOptions,
    torque: s.torque,
    launchChar: char(s.launchChar),
    spinChar: char(s.spinChar),
    tempoFit: s.tempoFit?.filter((t): t is Tempo => ['smooth', 'moderate', 'aggressive'].includes(t)),
    speedMinMph: s.speedMinMph,
    speedMaxMph: s.speedMaxMph,
    msrp: s.msrp || undefined,
    tipStiffness: s.tipStiffness,
    buttStiffness: s.buttStiffness,
    kickPoint: (['low', 'mid', 'high'] as const).find((k) => k === s.kickPoint),
    counterBalanced: s.counterBalanced,
    bendProfileDescription: s.bendProfile,
    sourceId: s.id,
    listing,
  };
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** A stock shaft under its maker: "Mitsubishi (OEM exclusive)" → Mitsubishi,
 *  and the maker's name dropped from the front of the model. */
function asMakerListing(s: CatalogShaft): CatalogShaft {
  const maker = (s.madeBy ?? s.brand).replace(/\s*\(.*\)$/, '').trim();
  const model = s.model.toLowerCase().startsWith(`${maker.toLowerCase()} `)
    ? s.model.slice(maker.length + 1)
    : s.model;
  return { ...s, brand: maker, model };
}

const STOCK_LISTINGS = new Map<string, { family: ShaftFamily; weightClass: ShaftWeightClass }>();

function buildFamilies(): ShaftFamily[] {
  const families = new Map<string, ShaftFamily>();
  const add = (s: CatalogShaft, stockBrand?: string) => {
    const key = (s.line ? `${s.brand}|${s.line}` : `${s.brand}|${s.model}|${s.weightG}`).toLowerCase();
    let family = families.get(key);
    if (!family) {
      family = {
        id: s.line ? slug(`${s.brand} ${s.line}`) : s.id,
        brand: s.brand,
        model: s.line ?? s.model,
        isStock: !!stockBrand,
        discontinued: s.status === 'discontinued' || undefined,
        imageUrl: s.imageUrl,
        weightClasses: [],
      };
      families.set(key, family);
    }
    if (!stockBrand) family.isStock = false;
    if (stockBrand && !family.stockIn?.includes(stockBrand)) family.stockIn = [...(family.stockIn ?? []), stockBrand];
    // One weight class per weight: the first listing wins (aftermarket data
    // before stock, so a shaft sold both ways keeps its aftermarket specs).
    if (!family.weightClasses.some((w) => w.weightG === s.weightG)) {
      family.weightClasses.push(toWeightClass(s, stockBrand ? 'stock' : 'aftermarket'));
      family.weightClasses.sort((a, b) => a.weightG - b.weightG);
    }
    // A stock shaft paired with a head is scored as its head maker lists it.
    if (stockBrand) STOCK_LISTINGS.set(s.id, { family, weightClass: toWeightClass(s, 'stock') });
  };
  for (const s of shaftsDb.shafts as CatalogShaft[]) add(s);
  for (const raw of stockShaftsDb.shafts as CatalogShaft[]) add(asMakerListing(raw), raw.brand);
  return [...families.values()];
}

const FAMILIES = buildFamilies();

const HEADS: CurrentHead[] = (
  headsDb.heads as { id: string; brand: string; model: string; loftOptions: number[]; adjustable?: boolean; launchChar?: string; spinChar?: string }[]
).map((h) => ({
  id: h.id,
  brand: h.brand,
  model: h.model,
  lofts: h.loftOptions,
  adjustable: h.adjustable === true,
  launchChar: char(h.launchChar),
  spinChar: char(h.spinChar),
}));

/** Every shaft the tool scores: aftermarket first, then stock. */
export function listShaftFamilies(): ShaftFamily[] {
  return FAMILIES;
}

/** A stockShafts.json entry as the head's maker lists it, with its family. */
export function stockListing(id: string): { family: ShaftFamily; weightClass: ShaftWeightClass } | undefined {
  return STOCK_LISTINGS.get(id);
}

/** Driver heads offered as "your current driver". */
export function listCurrentHeads(): CurrentHead[] {
  return HEADS;
}
