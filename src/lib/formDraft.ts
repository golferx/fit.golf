import type { Dispatch, SetStateAction } from 'react';

/**
 * A form's answers kept for one round trip off the site (connecting The
 * Grint), so the golfer comes back to what they had typed. Session storage
 * only: it stays in this tab, is read once and deleted, and is ignored after
 * 30 minutes. The consent box is never kept; it is ticked fresh each time.
 */

const PREFIX = 'fit-draft:';
const MAX_AGE_MS = 30 * 60 * 1000;

export type DraftValues = Record<string, unknown>;

export function saveDraft(key: string, values: DraftValues): void {
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), values }));
  } catch {
    // Storage blocked or full: the golfer just starts the form again.
  }
}

/** Read the draft once and delete it. Null when there is none, or it is old. */
export function takeDraft(key: string): DraftValues | null {
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    if (raw === null) return null;
    sessionStorage.removeItem(PREFIX + key);
    const parsed = JSON.parse(raw) as { at?: unknown; values?: unknown };
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > MAX_AGE_MS) return null;
    if (!parsed.values || typeof parsed.values !== 'object') return null;
    return parsed.values as DraftValues;
  } catch {
    return null;
  }
}

/** One piece of form state, for saving and restoring by name. */
export interface DraftField {
  get: () => unknown;
  set: (v: unknown) => void;
}

/** Bind a useState pair. A restored value is applied only when it has the
 *  same type as the field (a string field takes a string), so a stale or
 *  edited draft can't put the form in a state it never had. */
export function field<T extends string | number | boolean>(
  value: T,
  set: Dispatch<SetStateAction<T>>
): DraftField {
  return {
    get: () => value,
    set: (v) => {
      if (typeof v === typeof value) set(v as T);
    },
  };
}

export function draftValues(fields: Record<string, DraftField>): DraftValues {
  return Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.get()]));
}

export function restoreDraft(fields: Record<string, DraftField>, draft: DraftValues): void {
  for (const [k, v] of Object.entries(draft)) {
    if (Object.prototype.hasOwnProperty.call(fields, k)) fields[k].set(v);
  }
}

/** Merge answer sets, keeping only non-empty answers; later sources win. */
export function answered(...sources: (DraftValues | null)[]): DraftValues {
  const out: DraftValues = {};
  for (const s of sources) {
    if (!s) continue;
    for (const k of Object.keys(s)) if (draftHas(s, k)) out[k] = s[k];
  }
  return out;
}

/** True when the draft has a non-empty answer for this field. */
export function draftHas(draft: DraftValues | null, key: string): boolean {
  const v = draft?.[key];
  return typeof v === 'string' ? v.trim() !== '' : v !== undefined && v !== null;
}
