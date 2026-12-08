import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { FEATURES } from '@/lib/features';
import { RETENTION_SECONDS } from '@/lib/retention';
import { getKv } from '@/lib/kv';

export const maxDuration = 15;
export const dynamic = 'force-dynamic';

/**
 * Referral submissions — both directions:
 *   type: "nominate-fitter"   — a golfer suggesting a good fitter
 *   type: "fitter-apply"      — a fitter wanting to join our network
 *
 * Stores to KV (always, for durable record) and forwards to
 * REFERRAL_EMAIL_TO via Resend (if configured).
 */

type ReferralType = 'nominate-fitter' | 'fitter-apply';

interface BaseEntry {
  id: string;
  timestamp: string;
  type: ReferralType;
  source: 'referral';
  userAgent?: string;
  ipHint?: string;
}

interface NominateEntry extends BaseEntry {
  type: 'nominate-fitter';
  nominatorEmail?: string;
  fitterName: string;
  fitterLocation: string;
  fitterContact?: string;
  whatMakesThemGreat?: string;
}

interface FitterApplyEntry extends BaseEntry {
  type: 'fitter-apply';
  contactName: string;
  businessName: string;
  email: string;
  phone?: string;
  website?: string;
  location: string;
  zip: string;
  launchMonitor: string;
  description?: string;
}

type Entry = NominateEntry | FitterApplyEntry;

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length < 320;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderEmailHtml(entry: Entry): { subject: string; html: string } {
  if (entry.type === 'nominate-fitter') {
    return {
      subject: `[fit.golf] Fitter nomination: ${entry.fitterName}`,
      html: `
        <div style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;margin:0 auto;padding:32px;">
          <h2 style="color:#141414;margin-bottom:8px;">Fitter Nomination</h2>
          <p style="color:#545454;margin-bottom:24px;">A user has nominated a fitter for our referral network.</p>

          <table style="width:100%;border-collapse:collapse;">
            <tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;width:180px;">Fitter / Shop Name</td><td style="padding:10px 12px;background:#f7f7f5;">${escapeHtml(entry.fitterName)}</td></tr>
            <tr><td style="padding:10px 12px;font-weight:600;">Location</td><td style="padding:10px 12px;">${escapeHtml(entry.fitterLocation)}</td></tr>
            ${entry.fitterContact ? `<tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;">Contact Info</td><td style="padding:10px 12px;background:#f7f7f5;">${escapeHtml(entry.fitterContact)}</td></tr>` : ''}
            ${entry.whatMakesThemGreat ? `<tr><td style="padding:10px 12px;font-weight:600;vertical-align:top;">Why Great</td><td style="padding:10px 12px;">${escapeHtml(entry.whatMakesThemGreat)}</td></tr>` : ''}
            ${entry.nominatorEmail ? `<tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;">Nominator Email</td><td style="padding:10px 12px;background:#f7f7f5;"><a href="mailto:${escapeHtml(entry.nominatorEmail)}">${escapeHtml(entry.nominatorEmail)}</a></td></tr>` : ''}
            <tr><td style="padding:10px 12px;font-weight:600;color:#545454;">Submitted</td><td style="padding:10px 12px;color:#545454;">${entry.timestamp}</td></tr>
            <tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;color:#545454;">Entry ID</td><td style="padding:10px 12px;background:#f7f7f5;color:#545454;font-family:monospace;">${entry.id}</td></tr>
          </table>
        </div>
      `,
    };
  }

  return {
    subject: `[fit.golf] Fitter application: ${entry.businessName}`,
    html: `
      <div style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;margin:0 auto;padding:32px;">
        <h2 style="color:#141414;margin-bottom:8px;">Fitter Application</h2>
        <p style="color:#545454;margin-bottom:24px;">A fitter has applied to join the fit.golf referral network.</p>

        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;width:180px;">Contact Name</td><td style="padding:10px 12px;background:#f7f7f5;">${escapeHtml(entry.contactName)}</td></tr>
          <tr><td style="padding:10px 12px;font-weight:600;">Business Name</td><td style="padding:10px 12px;">${escapeHtml(entry.businessName)}</td></tr>
          <tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;">Email</td><td style="padding:10px 12px;background:#f7f7f5;"><a href="mailto:${escapeHtml(entry.email)}">${escapeHtml(entry.email)}</a></td></tr>
          ${entry.phone ? `<tr><td style="padding:10px 12px;font-weight:600;">Phone</td><td style="padding:10px 12px;">${escapeHtml(entry.phone)}</td></tr>` : ''}
          ${entry.website ? `<tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;">Website</td><td style="padding:10px 12px;background:#f7f7f5;"><a href="${escapeHtml(entry.website)}" target="_blank">${escapeHtml(entry.website)}</a></td></tr>` : ''}
          <tr><td style="padding:10px 12px;font-weight:600;">Location</td><td style="padding:10px 12px;">${escapeHtml(entry.location)}</td></tr>
          <tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;">Zip</td><td style="padding:10px 12px;background:#f7f7f5;">${escapeHtml(entry.zip)}</td></tr>
          <tr><td style="padding:10px 12px;font-weight:600;">Launch Monitor</td><td style="padding:10px 12px;">${escapeHtml(entry.launchMonitor)}</td></tr>
          ${entry.description ? `<tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;vertical-align:top;">Services</td><td style="padding:10px 12px;background:#f7f7f5;">${escapeHtml(entry.description)}</td></tr>` : ''}
          <tr><td style="padding:10px 12px;font-weight:600;color:#545454;">Submitted</td><td style="padding:10px 12px;color:#545454;">${entry.timestamp}</td></tr>
          <tr><td style="padding:10px 12px;background:#f7f7f5;font-weight:600;color:#545454;">Entry ID</td><td style="padding:10px 12px;background:#f7f7f5;color:#545454;font-family:monospace;">${entry.id}</td></tr>
        </table>
      </div>
    `,
  };
}

export async function POST(req: NextRequest) {
  if (!FEATURES.fitterNetwork) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 5, 60_000)) {
      return NextResponse.json(
        { error: 'Too many submissions. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const type = body.type as ReferralType | undefined;

    if (!type || !['nominate-fitter', 'fitter-apply'].includes(type)) {
      return NextResponse.json({ error: 'Invalid submission type.' }, { status: 400 });
    }

    const id = Math.random().toString(36).slice(2, 12);
    const timestamp = new Date().toISOString();
    const userAgent = req.headers.get('user-agent') ?? undefined;

    let entry: Entry;

    if (type === 'nominate-fitter') {
      const fitterName = (body.fitterName ?? '').trim();
      const fitterLocation = (body.fitterLocation ?? '').trim();
      if (!fitterName || !fitterLocation) {
        return NextResponse.json(
          { error: 'Please provide at least the fitter name and location.' },
          { status: 400 }
        );
      }
      const nominatorEmail = (body.nominatorEmail ?? '').trim();
      if (nominatorEmail && !isValidEmail(nominatorEmail)) {
        return NextResponse.json({ error: 'Invalid email address.' }, { status: 400 });
      }
      entry = {
        id,
        timestamp,
        type,
        source: 'referral',
        userAgent,
        ipHint: ip,
        nominatorEmail: nominatorEmail || undefined,
        fitterName: fitterName.slice(0, 200),
        fitterLocation: fitterLocation.slice(0, 200),
        fitterContact: (body.fitterContact ?? '').trim().slice(0, 400) || undefined,
        whatMakesThemGreat: (body.whatMakesThemGreat ?? '').trim().slice(0, 1000) || undefined,
      };
    } else {
      const contactName = (body.contactName ?? '').trim();
      const businessName = (body.businessName ?? '').trim();
      const email = (body.email ?? '').trim().toLowerCase();
      const location = (body.location ?? '').trim();
      const zip = (body.zip ?? '').trim();
      const launchMonitor = (body.launchMonitor ?? '').trim();
      if (!contactName || !businessName || !email || !location || !zip || !launchMonitor) {
        return NextResponse.json(
          { error: 'Please complete all required fields.' },
          { status: 400 }
        );
      }
      if (!isValidEmail(email)) {
        return NextResponse.json({ error: 'Invalid email address.' }, { status: 400 });
      }
      entry = {
        id,
        timestamp,
        type,
        source: 'referral',
        userAgent,
        ipHint: ip,
        contactName: contactName.slice(0, 120),
        businessName: businessName.slice(0, 200),
        email,
        phone: (body.phone ?? '').trim().slice(0, 40) || undefined,
        website: (body.website ?? '').trim().slice(0, 300) || undefined,
        location: location.slice(0, 200),
        zip: zip.slice(0, 12),
        launchMonitor: launchMonitor.slice(0, 80),
        description: (body.description ?? '').trim().slice(0, 1500) || undefined,
      };
    }

    // Store to KV (durable record, doesn't depend on email)
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        await kv.set(`referral:${entry.id}`, JSON.stringify(entry), { ex: RETENTION_SECONDS.referral });
        await kv.lpush(`referral:all`, entry.id);
        await kv.lpush(`referral:type:${entry.type}`, entry.id);
      } catch (kvError) {
        console.warn('KV referral storage failed (non-fatal):', kvError);
      }
    }

    // Forward to email inbox via Resend
    const resendKey = process.env.RESEND_API_KEY;
    const toEmail = process.env.REFERRAL_EMAIL_TO;
    const fromEmail = process.env.REFERRAL_EMAIL_FROM;

    if (resendKey && toEmail && fromEmail) {
      try {
        const { Resend } = await import('resend');
        const resend = new Resend(resendKey);
        const { subject, html } = renderEmailHtml(entry);
        await resend.emails.send({
          from: fromEmail,
          to: toEmail,
          subject,
          html,
          replyTo:
            entry.type === 'nominate-fitter'
              ? entry.nominatorEmail
              : entry.type === 'fitter-apply'
              ? entry.email
              : undefined,
        });
      } catch (emailError) {
        console.warn('Email send failed (non-fatal — entry saved to KV):', emailError);
      }
    } else {
      console.info('Referral submission stored (Resend not configured):', {
        id: entry.id,
        type: entry.type,
      });
    }

    return NextResponse.json({ ok: true, id: entry.id });
  } catch (error) {
    console.error('Referral API error:', error);
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    );
  }
}
