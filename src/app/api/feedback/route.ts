import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { FEATURES } from '@/lib/features';
import { RETENTION_SECONDS } from '@/lib/retention';
import { getKv } from '@/lib/kv';

export const maxDuration = 15;
export const dynamic = 'force-dynamic';

/**
 * Feature request / feedback intake.
 * Stores to KV and forwards to FEEDBACK_EMAIL_TO via Resend.
 */

interface FeedbackEntry {
  id: string;
  email: string;
  message: string;
  timestamp: string;
  source: 'feedback';
  userAgent?: string;
  ipHint?: string;
  pageReferrer?: string;
}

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

export async function POST(req: NextRequest) {
  if (!FEATURES.feedback) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 5, 60_000)) {
      return NextResponse.json(
        { error: 'Too many submissions. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const email = (body.email ?? '').trim().toLowerCase();
    const message = (body.message ?? '').trim();

    if (!email || !isValidEmail(email)) {
      return NextResponse.json(
        { error: 'Please provide a valid email address.' },
        { status: 400 }
      );
    }
    if (!message || message.length < 10) {
      return NextResponse.json(
        { error: 'Please share your idea (10 characters minimum).' },
        { status: 400 }
      );
    }
    if (message.length > 5000) {
      return NextResponse.json(
        { error: 'Please keep your message under 5,000 characters.' },
        { status: 400 }
      );
    }

    const entry: FeedbackEntry = {
      id: Math.random().toString(36).slice(2, 12),
      email,
      message,
      timestamp: new Date().toISOString(),
      source: 'feedback',
      userAgent: req.headers.get('user-agent') ?? undefined,
      ipHint: ip,
      pageReferrer: req.headers.get('referer') ?? undefined,
    };

    // Persist to KV for durable record
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        await kv.set(`feedback:${entry.id}`, JSON.stringify(entry), { ex: RETENTION_SECONDS.feedback });
        await kv.lpush('feedback:all', entry.id);
      } catch (kvError) {
        console.warn('KV feedback storage failed (non-fatal):', kvError);
      }
    }

    // Forward to inbox via Resend
    const resendKey = process.env.RESEND_API_KEY;
    const toEmail = process.env.FEEDBACK_EMAIL_TO;
    const fromEmail = process.env.REFERRAL_EMAIL_FROM;

    if (resendKey && toEmail && fromEmail) {
      try {
        const { Resend } = await import('resend');
        const resend = new Resend(resendKey);

        // First 80 chars of message become the subject line for easy scanning
        const preview = message.length > 80 ? message.slice(0, 80) + '…' : message;
        const subject = `[fit.golf] Feedback: ${preview}`;

        const html = `
          <div style="font-family:system-ui,-apple-system,sans-serif;max-width:640px;margin:0 auto;padding:32px;">
            <h2 style="color:#141414;margin-bottom:8px;">New Feedback</h2>
            <p style="color:#545454;margin-bottom:24px;">A user submitted feedback through the site.</p>

            <div style="background:#f7f7f5;padding:20px;border:1px solid #d6d6d2;border-radius:0;margin-bottom:20px;">
              <div style="white-space:pre-wrap;color:#141414;line-height:1.6;font-size:15px;">${escapeHtml(message)}</div>
            </div>

            <table style="width:100%;border-collapse:collapse;font-size:13px;">
              <tr>
                <td style="padding:8px 12px;background:#f3f3f1;font-weight:600;width:140px;">From</td>
                <td style="padding:8px 12px;background:#f3f3f1;">
                  <a href="mailto:${escapeHtml(entry.email)}">${escapeHtml(entry.email)}</a>
                </td>
              </tr>
              <tr>
                <td style="padding:8px 12px;font-weight:600;">Submitted</td>
                <td style="padding:8px 12px;">${entry.timestamp}</td>
              </tr>
              ${entry.pageReferrer ? `<tr><td style="padding:8px 12px;background:#f3f3f1;font-weight:600;">Page</td><td style="padding:8px 12px;background:#f3f3f1;font-family:monospace;">${escapeHtml(entry.pageReferrer)}</td></tr>` : ''}
              <tr>
                <td style="padding:8px 12px;font-weight:600;color:#545454;">Entry ID</td>
                <td style="padding:8px 12px;color:#545454;font-family:monospace;">${entry.id}</td>
              </tr>
            </table>
          </div>
        `;

        await resend.emails.send({
          from: fromEmail,
          to: toEmail,
          subject,
          html,
          replyTo: entry.email,
        });
      } catch (emailError) {
        console.warn('Email send failed (non-fatal — entry saved to KV):', emailError);
      }
    } else {
      console.info('Feedback received (Resend not configured):', { id: entry.id, email });
    }

    return NextResponse.json({ ok: true, id: entry.id });
  } catch (error) {
    console.error('Feedback API error:', error);
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    );
  }
}
