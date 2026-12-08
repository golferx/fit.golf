import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { FEATURES } from '@/lib/features';
import { RETENTION_SECONDS } from '@/lib/retention';
import { getKv } from '@/lib/kv';

export const maxDuration = 10;
export const dynamic = 'force-dynamic';

export interface WaitlistEntry {
  id: string;
  email: string;
  zip: string;
  handicap?: string;
  swingSpeed?: number;
  sessionId?: string;
  timestamp: string;
  source: 'fitter-waitlist';
  userAgent?: string;
}

function isValidEmail(email: string): boolean {
  // Basic RFC-5322-ish check — good enough for a waitlist form
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length < 320;
}

function isValidZip(zip: string): boolean {
  // US 5-digit or 9-digit with hyphen; also allow non-US codes up to 10 chars
  return /^[0-9A-Za-z\- ]{3,10}$/.test(zip);
}

export async function POST(req: NextRequest) {
  if (!FEATURES.fitterNetwork) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    // Rate limit: 5 submissions per minute per IP (generous for legit users,
    // prevents scripted abuse)
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 5, 60_000)) {
      return NextResponse.json(
        { error: 'Too many submissions. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const email = (body.email ?? '').trim().toLowerCase();
    const zip = (body.zip ?? '').trim();

    if (!email || !isValidEmail(email)) {
      return NextResponse.json({ error: 'Please provide a valid email address.' }, { status: 400 });
    }
    if (!zip || !isValidZip(zip)) {
      return NextResponse.json({ error: 'Please provide a valid zip code.' }, { status: 400 });
    }

    const entry: WaitlistEntry = {
      id: Math.random().toString(36).slice(2, 12),
      email,
      zip,
      handicap: body.handicap,
      swingSpeed: typeof body.swingSpeed === 'number' ? body.swingSpeed : undefined,
      sessionId: body.sessionId,
      timestamp: new Date().toISOString(),
      source: 'fitter-waitlist',
      userAgent: req.headers.get('user-agent') ?? undefined,
    };

    // Store to Vercel KV if configured, else log and continue gracefully
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        // Individual record — kept 24 months (see src/lib/retention.ts)
        await kv.set(`waitlist:${entry.id}`, JSON.stringify(entry), { ex: RETENTION_SECONDS.waitlist });
        // Also push to a global list for easy export
        await kv.lpush('waitlist:all', entry.id);
        // And index by zip for future regional outreach
        await kv.lpush(`waitlist:zip:${entry.zip}`, entry.id);
      } catch (kvError) {
        console.warn('KV waitlist storage failed (non-fatal):', kvError);
      }
    } else {
      console.info('Waitlist entry received (KV not configured):', {
        id: entry.id,
        email: entry.email,
        zip: entry.zip,
      });
    }

    return NextResponse.json({ ok: true, id: entry.id });
  } catch (error) {
    console.error('Waitlist API error:', error);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
