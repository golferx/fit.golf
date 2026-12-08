/**
 * The Grint OAuth 2.0 (PKCE) integration.
 *
 * The Grint is a golf scoring + handicap app. Logging in with Grint lets us
 * pull a verified handicap, dexterity, and the user's current driver/equipment
 * — three required intake fields the user would otherwise type by hand — plus
 * round history for trend-based recommendations.
 *
 * Auth flow: pure PKCE public client. No client_secret. Tokens are stored
 * server-side in KV, keyed by an opaque `grint_session` cookie set on the user.
 *
 * Endpoints (sandbox vs prod toggle via THE_GRINT_BASE_URL env):
 *   - GET  {base}/oauth/authorize
 *   - POST {base}/oauth/token
 *   - GET  {base}/{version}/users/current
 *   - GET  {base}/{version}/equipments/users/{user_id}
 *   - GET  {base}/{version}/users/{userId}/scoring-record
 *   - GET  {base}/{version}/scoring/history
 */

import { getKv } from '@/lib/kv';

export const GRINT_BASE_URL =
  process.env.THE_GRINT_BASE_URL ?? 'https://api-sandbox.thegrint.com';

/**
 * Data-API version path segment. Production is on v5; the old sandbox was v4.
 * Defaults to v5 — override with THE_GRINT_API_VERSION=v4 only if pointing at
 * a v4 host. OAuth endpoints (/oauth/authorize, /oauth/token) are NOT
 * versioned. NOTE: GRINT_BASE_URL must be the HOST ONLY (no version, no
 * trailing slash), e.g. https://api.thegrint.com — the version lives here.
 */
export const GRINT_API_VERSION = process.env.THE_GRINT_API_VERSION ?? 'v5';

export const GRINT_CLIENT_ID = process.env.THE_GRINT_CLIENT_ID ?? '';

/** Default redirect URI — must be whitelisted in the Grint dashboard. */
export const GRINT_REDIRECT_URI =
  process.env.THE_GRINT_REDIRECT_URI ??
  (process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}/api/auth/grint/callback`
    : 'http://localhost:3000/api/auth/grint/callback');

/**
 * Scopes we request. Grint whitelists scopes per Client ID — `basic-user`
 * is what they've granted us by default (covers /users/current, equipment,
 * and scoring history). Requesting unapproved scopes returns
 * `error: unauthorized_scopes` from /oauth/authorize, so keep this list
 * tight and only expand after Grint confirms additional scopes are
 * granted for our Client ID.
 */
export const GRINT_SCOPES = 'basic-user';

/** TTL for the stored token bundle: 90 days. TheGrint doesn't document the
 *  refresh-token lifetime; if a refresh fails we ask the golfer to reconnect. */
export const GRINT_TOKEN_TTL_SECONDS = 90 * 86400;

export interface GrintTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // unix seconds
  grintUserId?: string | number;
  scope?: string;
}

// ─── PKCE helpers ──────────────────────────────────────────────────────────

/** Generate a random URL-safe string of N bytes (encoded base64url). */
export function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/** RFC 7636: code_verifier — 43–128 chars, [A-Za-z0-9-._~]. 32 bytes → 43 chars base64url. */
export function generateCodeVerifier(): string {
  return randomBase64Url(32);
}

/** RFC 7636: code_challenge = BASE64URL(SHA256(verifier)). */
export async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(hash));
}

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ─── Token storage (KV) ────────────────────────────────────────────────────

export async function saveTokens(grintSessionId: string, tokens: GrintTokens): Promise<void> {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    throw new Error('KV not configured — cannot persist Grint tokens');
  }
  const kv = await getKv();
  await kv.set(`grint:tokens:${grintSessionId}`, JSON.stringify(tokens), {
    ex: GRINT_TOKEN_TTL_SECONDS,
  });
}

export async function loadTokens(grintSessionId: string): Promise<GrintTokens | null> {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
  const kv = await getKv();
  const raw = await kv.get(`grint:tokens:${grintSessionId}`);
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : (raw as GrintTokens);
  } catch {
    return null;
  }
}

export async function deleteTokens(grintSessionId: string): Promise<void> {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return;
  const kv = await getKv();
  await kv.del(`grint:tokens:${grintSessionId}`);
}

// ─── Token exchange + refresh ──────────────────────────────────────────────

interface GrintTokenResponse {
  token_type: string;
  expires_in: number;
  access_token: string;
  refresh_token: string;
  scope?: string;
}

/** Exchange the auth code for tokens (called from the OAuth callback). */
export async function exchangeCodeForTokens(
  code: string,
  codeVerifier: string
): Promise<GrintTokens> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: GRINT_CLIENT_ID,
    redirect_uri: GRINT_REDIRECT_URI,
    code,
    code_verifier: codeVerifier,
  });

  const res = await fetch(`${GRINT_BASE_URL}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Grint token exchange failed (${res.status}): ${text}`);
  }

  const json = (await res.json()) as GrintTokenResponse;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Math.floor(Date.now() / 1000) + (json.expires_in ?? 18000) - 60, // 60s safety buffer
    scope: json.scope,
  };
}

/** Use the refresh_token to get a fresh access_token. */
export async function refreshTokens(refreshToken: string): Promise<GrintTokens> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: GRINT_CLIENT_ID,
    refresh_token: refreshToken,
    scope: GRINT_SCOPES,
  });

  const res = await fetch(`${GRINT_BASE_URL}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Grint token refresh failed (${res.status}): ${text}`);
  }

  const json = (await res.json()) as GrintTokenResponse;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Math.floor(Date.now() / 1000) + (json.expires_in ?? 18000) - 60,
    scope: json.scope,
  };
}

// ─── Authenticated API fetch (with auto-refresh) ───────────────────────────

/**
 * Fetch a Grint API endpoint with automatic token refresh on 401.
 * Returns the parsed JSON body and (if refreshed) the updated tokens — the
 * caller is responsible for persisting the updated bundle back to KV.
 */
export async function grintFetch<T = unknown>(
  path: string,
  tokens: GrintTokens,
  init: RequestInit = {}
): Promise<{ data: T; updatedTokens?: GrintTokens }> {
  const url = path.startsWith('http') ? path : `${GRINT_BASE_URL}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${tokens.accessToken}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };

  let res = await fetch(url, { ...init, headers });

  let updatedTokens: GrintTokens | undefined;
  if (res.status === 401 && tokens.refreshToken) {
    // Try one refresh + retry
    updatedTokens = await refreshTokens(tokens.refreshToken);
    headers.Authorization = `Bearer ${updatedTokens.accessToken}`;
    res = await fetch(url, { ...init, headers });
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Grint API ${path} failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as T;
  return { data, updatedTokens };
}

// ─── Response shape helpers ────────────────────────────────────────────────

/**
 * Normalise an arbitrary Grint equipment response into the fields we care
 * about — specifically: their current driver (with self-reported distance
 * and parsed characteristics like loft/flex), hand (dexterity), and the
 * full bag for context.
 *
 * The `characteristic[]` array per equipment is loosely-typed in the docs
 * — each entry is `{ characteristic_id, value_id, value }`. We don't have
 * a documented characteristic_id → name map, so for the driver we parse
 * the `value` strings heuristically to recover loft and flex:
 *   - Loft: matches a degree value (e.g. "10.5°", "9.0°", "10.5") → currentLoftDeg
 *   - Flex: matches a known flex label ("Stiff", "Regular", "X-Stiff", etc.)
 *   - Anything else is preserved as a raw key/value list for the rationale
 */
export interface NormalisedGrintEquipment {
  hand?: 'Right' | 'Left' | string;
  driver?: {
    brand?: string;
    model?: string;
    equipmentId?: string | number;
    /** Self-reported carry distance for the driver — sanity-check on swing speed */
    distanceYds?: number;
    /** Parsed loft from characteristic[] (e.g. 10.5) */
    loftDeg?: number;
    /** Parsed flex from characteristic[] (e.g. "Stiff") */
    flex?: string;
    /** Parsed shaft length in inches (e.g. 45.5) */
    lengthIn?: number;
    /** Parsed lie angle in degrees (e.g. 58) */
    lieDeg?: number;
    /** Parsed shaft model string (e.g. "Ventus Blue 6") */
    shaftModel?: string;
    /** Full characteristic list, kept for the rationale prompt */
    characteristics?: Array<{ value: string }>;
  };
  fullList: Array<{
    equipmentId: string | number;
    category: string;
    brand: string;
    name: string;
    distanceYds?: number;
  }>;
}

interface RawGrintEquipment {
  data?: {
    hand?: string;
    team?: string;
    team_brand?: Record<string, unknown>;
    equipments?: Array<{
      equipment_id: string | number;
      name: string;
      club_distance?: number | string | null;
      category?: { category_id?: string | number; name?: string };
      brand?: { brand_id?: string | number; name?: string };
      characteristic?: Array<{
        characteristic_id?: string | number;
        value_id?: string | number;
        value?: string;
      }>;
    }>;
  };
}

const FLEX_PATTERNS = [
  { rx: /\bx[-\s]?stiff\b/i, label: 'X-Stiff' },
  { rx: /\bstiff\b/i, label: 'Stiff' },
  { rx: /\bregular\b/i, label: 'Regular' },
  { rx: /\bsenior\b/i, label: 'Senior' },
  { rx: /\b(amateur|a[-\s]?flex)\b/i, label: 'Amateur' },
  { rx: /\b(ladies|l[-\s]?flex)\b/i, label: 'Ladies' },
];

/**
 * Parse the loosely-typed `characteristic[]` array on a driver entry into
 * the structured fields we care about. Each entry is just
 * `{ characteristic_id, value_id, value }` with no field name, so we
 * pattern-match the `value` strings:
 *   - loft:        7–16 with optional ° / "deg"
 *   - flex:        keyword (Stiff / Regular / etc.)
 *   - lengthIn:    42–48 with "in" or " (inches)
 *   - lieDeg:      54–64 with ° (driver lie range) — distinct from loft range
 *   - shaftModel:  longest remaining alpha-heavy value that isn't any of
 *                  the above (e.g. "Ventus Blue 6", "HZRDUS Smoke")
 * Anything unmatched is preserved in the raw characteristics list so the
 * rationale prompt can still reference it.
 */
function parseDriverCharacteristics(
  chars: Array<{ value?: string }> | undefined
): {
  loftDeg?: number;
  flex?: string;
  lengthIn?: number;
  lieDeg?: number;
  shaftModel?: string;
} {
  if (!chars || chars.length === 0) return {};
  let loftDeg: number | undefined;
  let flex: string | undefined;
  let lengthIn: number | undefined;
  let lieDeg: number | undefined;
  let shaftModel: string | undefined;

  for (const c of chars) {
    const v = c.value?.trim();
    if (!v) continue;

    // Loft: 7–16 with optional degree marker
    if (loftDeg === undefined) {
      const m = v.match(/(\d+(?:\.\d+)?)\s*(?:°|deg|degrees?)?/i);
      if (m) {
        const n = parseFloat(m[1]);
        if (Number.isFinite(n) && n >= 7 && n <= 16 && !/in\b|"|inch/i.test(v)) {
          loftDeg = n;
          continue;
        }
      }
    }
    // Length: 42–48 inches
    if (lengthIn === undefined) {
      const m = v.match(/(\d{2}(?:\.\d+)?)\s*(?:in\b|"|inch)/i);
      if (m) {
        const n = parseFloat(m[1]);
        if (Number.isFinite(n) && n >= 42 && n <= 48) {
          lengthIn = n;
          continue;
        }
      }
    }
    // Lie: 54–64° (driver lie range — above the loft range so no overlap)
    if (lieDeg === undefined) {
      const m = v.match(/(\d{2}(?:\.\d+)?)\s*°/);
      if (m) {
        const n = parseFloat(m[1]);
        if (Number.isFinite(n) && n >= 54 && n <= 64) {
          lieDeg = n;
          continue;
        }
      }
    }
    // Flex: keyword
    if (flex === undefined) {
      let matched = false;
      for (const { rx, label } of FLEX_PATTERNS) {
        if (rx.test(v)) {
          flex = label;
          matched = true;
          break;
        }
      }
      if (matched) continue;
    }
    // Shaft model: an alpha-heavy value (≥4 chars, contains letters) that
    // wasn't matched above. Keep the longest such candidate — shaft model
    // strings ("Fujikura Ventus Blue 6") tend to be the longest free text.
    if (/[a-z]{3,}/i.test(v) && v.length >= 4) {
      if (!shaftModel || v.length > shaftModel.length) shaftModel = v;
    }
  }
  return { loftDeg, flex, lengthIn, lieDeg, shaftModel };
}

function toYards(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function normaliseEquipment(raw: RawGrintEquipment): NormalisedGrintEquipment {
  const list = raw?.data?.equipments ?? [];
  const fullList = list.map((e) => ({
    equipmentId: e.equipment_id,
    category: e.category?.name ?? 'Unknown',
    brand: e.brand?.name ?? 'Unknown',
    name: e.name,
    distanceYds: toYards(e.club_distance),
  }));

  // Find the driver. Grint's category name is "Driver" (singular) with
  // category_id 1 — the previous exact-match on "drivers" (plural) never
  // matched, so the driver was silently dropped for every user. Match by
  // name prefix (covers "Driver"/"Drivers") OR the category id.
  const driverEntry = list.find((e) => {
    const catName = (e.category?.name ?? '').toLowerCase();
    const catId = String(e.category?.category_id ?? '');
    return catName.startsWith('driver') || catId === '1';
  });

  let driver: NormalisedGrintEquipment['driver'];
  if (driverEntry) {
    const { loftDeg, flex, lengthIn, lieDeg, shaftModel } = parseDriverCharacteristics(
      driverEntry.characteristic
    );
    driver = {
      brand: driverEntry.brand?.name,
      model: driverEntry.name,
      equipmentId: driverEntry.equipment_id,
      distanceYds: toYards(driverEntry.club_distance),
      loftDeg,
      flex,
      lengthIn,
      lieDeg,
      shaftModel,
      characteristics: (driverEntry.characteristic ?? [])
        .filter((c) => c.value !== undefined && c.value !== null && c.value !== '')
        .map((c) => ({ value: String(c.value) })),
    };
  }

  return {
    hand: raw?.data?.hand,
    driver,
    fullList,
  };
}
