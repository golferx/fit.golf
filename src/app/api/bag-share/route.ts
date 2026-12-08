import { NextRequest, NextResponse } from 'next/server';
import { SITE_URL } from '@/lib/siteMeta';
import { checkRateLimit, checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { RETENTION_SECONDS } from '@/lib/retention';
import type { BagFitResult } from '@/app/api/bag-fit/route';
import type { ClubPick } from '@/lib/bagFitter';
import { getKv } from '@/lib/kv';
import { allClubs } from '@/lib/clubs';
import { buildBagAffiliatesMap } from '@/lib/bagAffiliates';
import { scrubForEmail, stripLinks } from '@/lib/emailSafety';

/**
 * Email a bag-fitting result (parallel to /api/share for drivers).
 *
 * Called by the bag result's "Email this fit" form. Sends an HTML summary of
 * the three slot picks via Resend, with affiliate-tracked Shop links so
 * we earn commissions on email-driven conversions too.
 *
 * Nothing in the request is mailed as-is (see src/lib/emailSafety.ts): every
 * pick is replaced by our catalog's copy of that club, Shop links are built
 * here from the club ids, and free text loses its links. Rate limits are
 * shared across server instances, per sender IP and per recipient address.
 * Graceful degradation if Resend isn't configured (logs, returns ok).
 */

const CLUBS_BY_ID = new Map(allClubs().map((c) => [c.id, c]));

/** The request's bag result with every pick swapped for our catalog's club
 *  (unknown clubs dropped), numbers forced to numbers and free text de-linked. */
function trustedBagResult(raw: unknown): BagFitResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  const scrubbed = scrubForEmail(raw, (obj) => {
    if (!('club' in obj)) return obj;
    const id = (obj.club as { id?: unknown } | null)?.id;
    const club = typeof id === 'string' ? CLUBS_BY_ID.get(id) : undefined;
    if (!club) return undefined;
    return { club, stampedLoft: num(obj.stampedLoft), adjustment: num(obj.adjustment), score: num(obj.score) };
  }) as BagFitResult;
  if (!scrubbed?.topSlot || !scrubbed.secondary || !scrubbed.longIron || !scrubbed.profileSummary) return null;
  scrubbed.profileSummary.clubSpeedMph = num(scrubbed.profileSummary.clubSpeedMph);
  scrubbed.secondary.numSlots = num(scrubbed.secondary.numSlots);
  return scrubbed;
}

export const maxDuration = 15;
export const dynamic = 'force-dynamic';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pickRow(p: ClubPick, affiliateUrl?: string): string {
  const effective = p.stampedLoft + p.adjustment;
  const adj =
    p.adjustment === 0
      ? ''
      : ` <span style="color:#545454;font-style:italic">(stamped ${p.stampedLoft}° ${
          p.adjustment > 0 ? '+' : ''
        }${p.adjustment}°)</span>`;
  const shop = affiliateUrl
    ? `<a href="${escapeHtml(affiliateUrl)}" style="color:#0645ad;font-weight:700;text-decoration:none">View at 2nd Swing</a>`
    : '';
  return `
    <div style="padding:12px 0;border-top:1px solid #E3DAC4">
      <div style="font-size:15px;font-weight:700;color:#141414">${escapeHtml(p.club.brand)} ${escapeHtml(p.club.model)}</div>
      <div style="font-size:13px;color:#1F2A22;margin-top:2px">Set to <strong>${effective}°</strong>${adj}</div>
      <div style="font-size:12px;color:#545454;margin-top:4px">${escapeHtml(p.club.family)} · launch ${escapeHtml(p.club.launchChar)} · spin ${escapeHtml(p.club.spinChar)}</div>
      ${shop ? `<div style="margin-top:6px">${shop}</div>` : ''}
    </div>
  `;
}

function renderBagEmailHtml(opts: {
  result: BagFitResult;
  rationale: { headline: string; body: string } | null;
  affiliates: Record<string, { url: string; merchant: string }> | null;
  senderNote?: string;
  shareUrl: string;
}): string {
  const { result, rationale, affiliates, senderNote, shareUrl } = opts;
  const { profileSummary, topSlot, secondary, longIron } = result;

  const aff = (id: string) => affiliates?.[id]?.url;

  const topSlotPicks = topSlot.primaryPicks.map((p) => pickRow(p, aff(p.club.id))).join('');
  const secondaryBlocks = secondary.slots
    .map((s) => `
      <div style="margin-top:18px;padding-top:14px;border-top:1px dashed #d6d6d2">
        <div style="font-size:13px;color:#545454;font-weight:700;text-transform:uppercase;letter-spacing:.08em">${escapeHtml(secondaryLabelForEmail(s.decision.type, s.decision.targetLoft))}</div>
        ${s.picks.map((p) => pickRow(p, aff(p.club.id))).join('')}
      </div>
    `)
    .join('');
  const longIronPicks =
    longIron.picks.length > 0
      ? longIron.picks.map((p) => pickRow(p, aff(p.club.id))).join('')
      : `<div style="padding:12px 0;color:#545454;font-style:italic">${escapeHtml(longIron.decision.longIronNote)}</div>`;

  return `
<!doctype html>
<html>
<body style="margin:0;padding:0;background:#ffffff;font-family:Georgia,serif;color:#141414">
  <div style="max-width:640px;margin:0 auto;padding:32px 24px">
    <h1 style="font-family:Georgia,serif;font-size:28px;font-weight:500;margin:0 0 8px">Your top-of-bag fitting</h1>
    <p style="font-size:14px;color:#545454;line-height:1.6;margin:0 0 24px">
      Built for <strong>${profileSummary.clubSpeedMph} mph</strong> driver speed, handicap <strong>${escapeHtml(profileSummary.handicap)}</strong>, ${escapeHtml(profileSummary.topSlotUse)} use of the top slot.
    </p>

    ${rationale?.headline ? `<p style="font-size:15px;color:#141414;line-height:1.55;font-style:italic;padding:10px 14px;background:#E8F0E9;border-left:3px solid #141414;border-radius:0 4px 4px 0;margin:0 0 24px">${escapeHtml(rationale.headline)}</p>` : ''}

    ${senderNote ? `<div style="padding:14px 16px;background:#f7f7f5;border:1px solid #8a8a86;border-radius:0;margin:0 0 20px;font-size:14px;color:#1F2A22">${escapeHtml(senderNote)}</div>` : ''}

    <div style="background:white;border:1px solid #d6d6d2;border-radius:0;padding:20px;margin-bottom:14px">
      <div style="font-size:11px;color:#545454;font-weight:700;text-transform:uppercase;letter-spacing:.12em">Top slot · just below the driver</div>
      <div style="font-size:15px;color:#141414;font-weight:700;margin-top:6px">${escapeHtml(topSlotClassLabel(topSlot.decision))}</div>
      <p style="font-size:13px;color:#1F2A22;line-height:1.55;margin:8px 0 4px">${escapeHtml(topSlot.decision.reason)}</p>
      ${topSlotPicks}
    </div>

    ${secondary.numSlots > 0 ? `
      <div style="background:white;border:1px solid #d6d6d2;border-radius:0;padding:20px;margin-bottom:14px">
        <div style="font-size:11px;color:#545454;font-weight:700;text-transform:uppercase;letter-spacing:.12em">Secondary slot · gap to your irons</div>
        <p style="font-size:13px;color:#1F2A22;line-height:1.55;margin:8px 0 0">
          One club between your top slot and your ${escapeHtml(secondary.longestIron.label)}.
        </p>
        ${secondaryBlocks}
      </div>
    ` : ''}

    <div style="background:white;border:1px solid #d6d6d2;border-radius:0;padding:20px;margin-bottom:14px">
      <div style="font-size:11px;color:#545454;font-weight:700;text-transform:uppercase;letter-spacing:.12em">4-iron slot · start of your iron set</div>
      <div style="font-size:15px;color:#141414;font-weight:700;margin-top:6px">${escapeHtml(longIronTypeLabel(longIron.decision.type, longIron.decision.woodName))}</div>
      <p style="font-size:13px;color:#1F2A22;line-height:1.55;margin:8px 0 4px">${escapeHtml(longIron.decision.reason)}</p>
      ${longIronPicks}
    </div>

    ${rationale?.body ? `<div style="background:#f3f3f1;border-radius:0;padding:18px 20px;margin-bottom:14px"><div style="font-size:11px;color:#545454;font-weight:700;text-transform:uppercase;letter-spacing:.12em;margin-bottom:8px">Why this bag</div><p style="font-size:14px;color:#1F2A22;line-height:1.65;margin:0">${escapeHtml(rationale.body)}</p></div>` : ''}

    <p style="font-size:12px;color:#545454;line-height:1.5;text-align:center;margin-top:32px">
      Generated by <a href="${escapeHtml(shareUrl)}" style="color:#0645ad">fit.golf</a> · Shop links go to our affiliates; we earn a commission on purchases, and it does not affect the picks.
    </p>
  </div>
</body>
</html>
  `.trim();
}

function topSlotClassLabel(decision: {
  primary: 'mini-driver' | 'fairway-wood';
  fwClass: '' | '3-wood' | '4-wood';
}): string {
  if (decision.primary === 'mini-driver') return 'Mini-driver';
  if (decision.fwClass === '3-wood') return '3-wood (15°)';
  if (decision.fwClass === '4-wood') return '4-wood (~17°)';
  return 'Fairway wood';
}

function longIronTypeLabel(t: string, woodName: string): string {
  if (t === 'high-loft-wood') return woodName.replace(/^./, (c) => c.toUpperCase());
  if (t === 'utility-iron') return 'Utility / driving iron';
  if (t === 'long-iron') return 'Traditional long iron';
  return 'Hybrid';
}

/** Conventional wood/hybrid name for an email block. Duplicates the
 *  bagFitter / BagResults helpers so this route stays self-contained. */
function woodNameForLoft(loft: number): string {
  if (loft <= 13.5) return 'strong 3-wood';
  if (loft <= 15.5) return '3-wood';
  if (loft <= 17.5) return '4-wood';
  if (loft <= 19) return '5-wood';
  if (loft <= 22.5) return '7-wood';
  if (loft <= 25) return '9-wood';
  if (loft <= 27) return '11-wood';
  return '13-wood';
}
function hybridNameForLoft(loft: number): string {
  if (loft <= 18) return '2-hybrid';
  if (loft <= 20) return '3-hybrid';
  if (loft <= 23) return '4-hybrid';
  if (loft <= 26) return '5-hybrid';
  if (loft <= 29) return '6-hybrid';
  return '7-hybrid';
}
function secondaryLabelForEmail(t: 'fairway-wood' | 'hybrid', loft: number): string {
  if (t === 'fairway-wood') return `${woodNameForLoft(loft)} (~${loft}°)`;
  return `${hybridNameForLoft(loft)} (~${loft}°)`;
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 5, 60_000)) {
      return NextResponse.json(
        { error: 'Too many shares. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const recipients: string[] = (body.recipients ?? '')
      .split(/[,\s;]+/)
      .map((s: string) => s.trim().toLowerCase())
      .filter(Boolean);
    const senderEmail = ((body.senderEmail ?? '') as string).trim().toLowerCase();
    const senderNote = stripLinks(body.senderNote, 1000);
    const ccSelf: boolean = !!body.ccSelf;
    const result = trustedBagResult(body.result);
    const rationale =
      body.rationale && typeof body.rationale === 'object'
        ? {
            headline: stripLinks((body.rationale as { headline?: unknown }).headline, 300),
            body: stripLinks((body.rationale as { body?: unknown }).body, 2000),
          }
        : null;
    const sessionId =
      typeof body.sessionId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.sessionId)
        ? body.sessionId
        : undefined;
    // Shop links are always built here from the club ids, never taken from the request.
    const affiliates = result ? buildBagAffiliatesMap(result) : null;

    if (!result) {
      return NextResponse.json({ error: 'Missing bag fitting data.' }, { status: 400 });
    }
    if (recipients.length === 0) {
      return NextResponse.json(
        { error: 'Please add at least one recipient email.' },
        { status: 400 }
      );
    }
    if (recipients.length > 5) {
      return NextResponse.json(
        { error: 'You can share with up to 5 recipients at a time.' },
        { status: 400 }
      );
    }
    for (const r of recipients) {
      if (!isValidEmail(r)) {
        return NextResponse.json(
          { error: `"${r}" is not a valid email address.` },
          { status: 400 }
        );
      }
    }
    if (ccSelf && senderEmail && !isValidEmail(senderEmail)) {
      return NextResponse.json({ error: 'Please check your email address.' }, { status: 400 });
    }
    // Shared limits: 10 emails per hour per sender, 3 per day per recipient.
    const recipientLimits = await Promise.all(
      [...recipients, ...(ccSelf && senderEmail ? [senderEmail] : [])].map((r) =>
        checkSharedRateLimit(`email-to:${r}`, 3, 86_400)
      )
    );
    if (!(await checkSharedRateLimit(`share-ip:${ip}`, 10, 3_600)) || recipientLimits.includes(false)) {
      return NextResponse.json(
        { error: 'Too many emails sent recently. Please try again later.' },
        { status: 429 }
      );
    }

    const html = renderBagEmailHtml({
      result,
      rationale,
      affiliates,
      senderNote: senderNote || undefined,
      shareUrl: SITE_URL,
    });

    const fromEmail = process.env.REFERRAL_EMAIL_FROM;
    const subject = 'Your fit.golf top-of-bag picks';

    // Persist a share event for analytics (mirrors driver /api/share).
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        const id = Math.random().toString(36).slice(2, 12);
        await kv.set(
          `bag-share:${id}`,
          JSON.stringify({
            id,
            timestamp: new Date().toISOString(),
            recipientCount: recipients.length,
            ccSelf,
            senderEmail: senderEmail || undefined,
            sessionId,
            ipHint: ip,
          }),
          { ex: RETENTION_SECONDS.bagShare }
        );
        await kv.lpush('bag-share:all', id);
      } catch (kvError) {
        console.warn('KV bag-share storage failed (non-fatal):', kvError);
      }
    }

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey || !fromEmail) {
      console.info(`Bag share submitted, email not configured (${recipients.length} recipient(s))`);
      return NextResponse.json({
        ok: true,
        warning: 'Email service not configured. Share recorded but email not sent.',
      });
    }

    const { Resend } = await import('resend');
    const resend = new Resend(resendKey);
    await resend.emails.send({
      from: fromEmail,
      to: recipients,
      subject,
      html,
      replyTo: senderEmail || undefined,
      cc:
        ccSelf && senderEmail && !recipients.includes(senderEmail)
          ? [senderEmail]
          : undefined,
    });

    return NextResponse.json({ ok: true, recipientCount: recipients.length });
  } catch (error) {
    console.error('Bag-share error:', error);
    return NextResponse.json(
      { error: 'Something went wrong sending the email. Please try again.' },
      { status: 500 }
    );
  }
}
