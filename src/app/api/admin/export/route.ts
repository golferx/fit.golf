import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/safeEqual';
import { getKv } from '@/lib/kv';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/**
 * Admin data export endpoint.
 *
 * Usage:
 *   GET /api/admin/export?type=sessions
 *   GET /api/admin/export?type=waitlist
 *   GET /api/admin/export?type=waitlist&zip=90210
 *   GET /api/admin/export?type=sessions&format=csv
 *   GET /api/admin/export?type=all
 *
 * Authentication: `Authorization: Bearer <ADMIN_EXPORT_TOKEN>` header only.
 *
 * Response formats:
 *   - format=json (default) — returns JSON array
 *   - format=csv — returns CSV with Content-Disposition for file download
 */

type ExportType = 'sessions' | 'waitlist' | 'referrals' | 'feedback' | 'conversions' | 'ratings' | 'all';

interface ExportResponse {
  type: ExportType;
  count: number;
  exportedAt: string;
  sessions?: unknown[];
  waitlist?: unknown[];
  referrals?: unknown[];
  feedback?: unknown[];
  conversions?: unknown[];
  ratings?: unknown[];
}

function unauthorized() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}

function sanitizeCsv(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'object' ? JSON.stringify(value) : String(value);
  // CSV-safe: wrap in quotes and escape internal quotes
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Array.from(
    rows.reduce<Set<string>>((set, row) => {
      Object.keys(row).forEach((k) => set.add(k));
      return set;
    }, new Set<string>())
  );
  const headerLine = headers.join(',');
  const lines = rows.map((row) => headers.map((h) => sanitizeCsv(row[h])).join(','));
  return [headerLine, ...lines].join('\n');
}

export async function GET(req: NextRequest) {
  const expectedToken = process.env.ADMIN_EXPORT_TOKEN;
  if (!expectedToken) {
    return NextResponse.json(
      { error: 'Server configuration error — admin token not set' },
      { status: 503 }
    );
  }

  // Auth: `Authorization: Bearer <token>` ONLY. Query-string tokens are no
  // longer accepted — they leak into server/CDN logs, browser history, and
  // Referer headers, and this endpoint exports PII. Compared in constant time.
  //   curl -H "Authorization: Bearer $ADMIN_EXPORT_TOKEN" ".../api/admin/export?type=all"
  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const url = new URL(req.url);

  if (!bearer || !safeEqual(bearer, expectedToken)) {
    return unauthorized();
  }

  // KV required for export
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) {
    return NextResponse.json(
      { error: 'KV storage is not configured. Cannot export.' },
      { status: 503 }
    );
  }

  const type = (url.searchParams.get('type') ?? 'all') as ExportType;
  const format = url.searchParams.get('format') ?? 'json';
  const zipFilter = url.searchParams.get('zip');

  if (!['sessions', 'waitlist', 'referrals', 'feedback', 'conversions', 'ratings', 'all'].includes(type)) {
    return NextResponse.json(
      { error: 'Invalid type. Must be one of: sessions, waitlist, referrals, feedback, conversions, ratings, all' },
      { status: 400 }
    );
  }

  try {
    const kv = await getKv();
    const output: ExportResponse = {
      type,
      count: 0,
      exportedAt: new Date().toISOString(),
    };

    // ─── Sessions ──────────────────────────────────────────────
    if (type === 'sessions' || type === 'all') {
      const keys: string[] = [];
      let cursor: string | number = 0;
      do {
        const result = (await kv.scan(cursor, { match: 'session:*', count: 500 })) as [
          string | number,
          string[]
        ];
        cursor = result[0];
        keys.push(...result[1]);
      } while (cursor !== 0 && cursor !== '0');

      const sessions = await Promise.all(
        keys.map(async (key) => {
          const raw = await kv.get(key);
          if (!raw) return null;
          try {
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
        })
      );
      output.sessions = sessions.filter(Boolean);
      output.count += output.sessions.length;
    }

    // ─── Waitlist ──────────────────────────────────────────────
    if (type === 'waitlist' || type === 'all') {
      let ids: string[] = [];
      if (zipFilter) {
        // Filtered by zip — use the zip index
        const zipIds = (await kv.lrange(`waitlist:zip:${zipFilter}`, 0, -1)) as string[];
        ids = zipIds ?? [];
      } else {
        // All waitlist entries
        const allIds = (await kv.lrange('waitlist:all', 0, -1)) as string[];
        ids = allIds ?? [];
      }

      const waitlist = await Promise.all(
        ids.map(async (id) => {
          const raw = await kv.get(`waitlist:${id}`);
          if (!raw) return null;
          try {
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
        })
      );
      output.waitlist = waitlist.filter(Boolean);
      output.count += output.waitlist.length;
    }

    // ─── Referrals (fitter nominations + applications) ─────────
    if (type === 'referrals' || type === 'all') {
      // Optional filter by referral type: nominate-fitter | fitter-apply
      const typeFilter = url.searchParams.get('referralType');
      const listKey = typeFilter
        ? `referral:type:${typeFilter}`
        : 'referral:all';
      const ids = ((await kv.lrange(listKey, 0, -1)) as string[]) ?? [];

      const referrals = await Promise.all(
        ids.map(async (id) => {
          const raw = await kv.get(`referral:${id}`);
          if (!raw) return null;
          try {
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
        })
      );
      output.referrals = referrals.filter(Boolean);
      output.count += output.referrals.length;
    }

    // ─── Feedback / feature requests ──────────────────────────
    if (type === 'feedback' || type === 'all') {
      const ids = ((await kv.lrange('feedback:all', 0, -1)) as string[]) ?? [];
      const feedback = await Promise.all(
        ids.map(async (id) => {
          const raw = await kv.get(`feedback:${id}`);
          if (!raw) return null;
          try {
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
        })
      );
      output.feedback = feedback.filter(Boolean);
      output.count += output.feedback.length;
    }

    // ─── Awin conversions (sales attributed back to recommendations) ──
    if (type === 'conversions' || type === 'all') {
      const productIdFilter = url.searchParams.get('productId');
      const sessionFilter = url.searchParams.get('sessionId');
      const statusFilter = url.searchParams.get('status');

      let listKey = 'awin:all';
      if (productIdFilter) listKey = `awin:by-product:${productIdFilter}`;
      else if (sessionFilter) listKey = `awin:by-session:${sessionFilter}`;
      else if (statusFilter) listKey = `awin:by-status:${statusFilter}`;

      const ids = ((await kv.lrange(listKey, 0, -1)) as string[]) ?? [];
      const conversions = await Promise.all(
        ids.map(async (id) => {
          const raw = await kv.get(`awin:conversion:${id}`);
          if (!raw) return null;
          try {
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
        })
      );
      output.conversions = conversions.filter(Boolean);
      output.count += output.conversions.length;
    }

    // ─── Ratings (post-fitting outcome signal) ─────────────────
    if (type === 'ratings' || type === 'all') {
      const ids = ((await kv.lrange('rating:all', 0, -1)) as string[]) ?? [];
      const ratings = await Promise.all(
        ids.map(async (id) => {
          const raw = await kv.get(`rating:${id}`);
          if (!raw) return null;
          try {
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            return null;
          }
        })
      );
      output.ratings = ratings.filter(Boolean);
      output.count += output.ratings.length;
    }

    // ─── CSV output ────────────────────────────────────────────
    if (format === 'csv') {
      // Flatten nested objects so CSV is usable
      const flat = (rows: unknown[]): Record<string, unknown>[] =>
        rows.map((row) => {
          if (typeof row !== 'object' || row === null) return {};
          const r = row as Record<string, unknown>;
          const flatRow: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(r)) {
            if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
              for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
                flatRow[`${k}.${nk}`] = Array.isArray(nv) || typeof nv === 'object'
                  ? JSON.stringify(nv)
                  : nv;
              }
            } else if (Array.isArray(v)) {
              flatRow[k] = JSON.stringify(v);
            } else {
              flatRow[k] = v;
            }
          }
          return flatRow;
        });

      let csv = '';
      const filenameDate = new Date().toISOString().slice(0, 10);
      let filename = `fitgolf-${type}-${filenameDate}.csv`;

      if (type === 'sessions') {
        csv = toCsv(flat(output.sessions ?? []));
      } else if (type === 'waitlist') {
        csv = toCsv(flat(output.waitlist ?? []));
        if (zipFilter) filename = `fitgolf-waitlist-${zipFilter}-${filenameDate}.csv`;
      } else if (type === 'referrals') {
        csv = toCsv(flat(output.referrals ?? []));
      } else if (type === 'feedback') {
        csv = toCsv(flat(output.feedback ?? []));
      } else if (type === 'conversions') {
        csv = toCsv(flat(output.conversions ?? []));
      } else if (type === 'ratings') {
        csv = toCsv(flat(output.ratings ?? []));
      } else {
        // 'all' — combine all sections with blank row separators
        const sessionsCsv = toCsv(flat(output.sessions ?? []));
        const waitlistCsv = toCsv(flat(output.waitlist ?? []));
        const referralsCsv = toCsv(flat(output.referrals ?? []));
        const feedbackCsv = toCsv(flat(output.feedback ?? []));
        const conversionsCsv = toCsv(flat(output.conversions ?? []));
        const ratingsCsv = toCsv(flat(output.ratings ?? []));
        csv =
          `# Sessions (${output.sessions?.length ?? 0})\n${sessionsCsv}\n\n` +
          `# Waitlist (${output.waitlist?.length ?? 0})\n${waitlistCsv}\n\n` +
          `# Referrals (${output.referrals?.length ?? 0})\n${referralsCsv}\n\n` +
          `# Feedback (${output.feedback?.length ?? 0})\n${feedbackCsv}\n\n` +
          `# Conversions (${output.conversions?.length ?? 0})\n${conversionsCsv}\n\n` +
          `# Ratings (${output.ratings?.length ?? 0})\n${ratingsCsv}`;
      }

      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    return NextResponse.json(output);
  } catch (error) {
    console.error('Admin export error:', error);
    return NextResponse.json(
      { error: 'Export failed. Check server logs.' },
      { status: 500 }
    );
  }
}
