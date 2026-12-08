import { NextRequest, NextResponse } from 'next/server';
import { SITE_URL } from '@/lib/siteMeta';
import { checkRateLimit, checkSharedRateLimit, getClientIp } from '@/lib/rateLimit';
import { RETENTION_SECONDS } from '@/lib/retention';
import { nearestLoft } from '@/lib/fittingEngine';
import type {
  Recommendation,
  SwingProfile,
  Rationale,
  HeadEntry,
  ShaftEntry,
  StockShaftEntry,
  GolfBallEntry,
} from '@/lib/types';
import { getKv } from '@/lib/kv';
import { compressionLabel } from '@/lib/ballCompression';
import { cleanName, scrubForEmail, stripLinks } from '@/lib/emailSafety';
import headsDb from '@/lib/heads.json';
import shaftsDb from '@/lib/shafts.json';
import stockShaftsDb from '@/lib/stockShafts.json';
import ballsDb from '@/lib/golfBalls.json';

export const maxDuration = 15;
export const dynamic = 'force-dynamic';

/**
 * Share fitting results via email.
 * Renders the recommendation as a clean HTML email and sends it to
 * the email address(es) the user provided. Optionally CCs the user
 * themselves and stores the share event in KV for analytics.
 *
 * Nothing in the request is mailed as-is (see src/lib/emailSafety.ts): heads,
 * shafts and balls are looked up in our catalogs by id, the player's name is
 * left out, and free text (note, sender name, rationale) loses its links.
 * Rate limits are shared across server instances, per sender IP and per
 * recipient address.
 */

const HEADS = new Map((headsDb.heads as unknown as HeadEntry[]).map((h) => [h.id, h]));
const SHAFTS = new Map((shaftsDb.shafts as unknown as ShaftEntry[]).map((x) => [x.id, x]));
const STOCK = new Map((stockShaftsDb.shafts as unknown as StockShaftEntry[]).map((x) => [x.id, x]));
const BALLS = new Map((ballsDb.balls as unknown as GolfBallEntry[]).map((b) => [b.id, b]));
const FLEX_CODES = new Set(['L', 'A', 'Senior', 'R', 'S', 'X', 'TX']);
const idOf = (v: unknown) => (v && typeof v === 'object' ? (v as { id?: unknown }).id : undefined);
const byId = <T,>(map: Map<string, T>, v: unknown): T | undefined => {
  const id = idOf(v);
  return typeof id === 'string' ? map.get(id) : undefined;
};
const finite = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fallback;

/** The request's recommendation rebuilt from our catalogs by id. Products the
 *  catalogs don't know are dropped; null when no head survives. */
function trustedRecommendation(raw: Partial<Recommendation> | undefined): Recommendation | null {
  if (!raw) return null;
  const topHeadsWithStock = (Array.isArray(raw.topHeadsWithStock) ? raw.topHeadsWithStock : [])
    .slice(0, 3)
    .flatMap((h) => {
      const head = byId(HEADS, h?.head);
      if (!head) return [];
      const stockShaft = byId(STOCK, h?.stockShaft) ?? null;
      const stockFlex = typeof h?.stockFlex === 'string' && FLEX_CODES.has(h.stockFlex) ? h.stockFlex : '';
      return [{ head, stockShaft, stockFlex, stockOptions: [] }];
    });
  if (topHeadsWithStock.length === 0) return null;
  const list = <T,>(v: unknown, map: Map<string, T>, max: number) =>
    (Array.isArray(v) ? v : []).slice(0, max).flatMap((x) => {
      const hit = byId(map, x);
      return hit ? [hit] : [];
    });
  const guide = raw.speedGuide;
  return {
    ...({} as Recommendation),
    baseLoft: finite(raw.baseLoft, 6, 16, 10.5),
    topHeads: topHeadsWithStock.map((h) => h.head),
    topHeadsWithStock,
    topShafts: list(raw.topShafts, SHAFTS, 3),
    speedGuide:
      guide && typeof guide.flex === 'string' && FLEX_CODES.has(guide.flex)
        ? {
            weightMin: finite(guide.weightMin, 30, 100, 0),
            weightMax: finite(guide.weightMax, 30, 100, 0),
            flex: guide.flex,
          }
        : null,
    tourBalls: list(raw.tourBalls, BALLS, 3),
    premiumBalls: list(raw.premiumBalls, BALLS, 3),
  };
}

/** Only the profile fields the email shows, checked. No name. */
function trustedProfile(raw: Partial<SwingProfile> | undefined): SwingProfile | null {
  if (!raw) return null;
  const spin = raw.spinCategory;
  return {
    ...({} as SwingProfile),
    clubSpeedMph: Math.round(finite(raw.clubSpeedMph, 40, 160, 0)),
    spinCategory: spin === 'low' || spin === 'ok' || spin === 'high' ? spin : 'ok',
    shaftPreference:
      raw.shaftPreference === 'aftermarket' || raw.shaftPreference === 'stock'
        ? raw.shaftPreference
        : undefined,
  };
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

function flexLabel(flex: string): string {
  const map: Record<string, string> = {
    L: 'Ladies',
    A: 'Senior',
    Senior: 'Senior',
    R: 'Regular',
    S: 'Stiff',
    X: 'X-Stiff',
    TX: 'Tour X-Stiff',
  };
  return map[flex] ?? flex;
}

function renderEmailHtml(opts: {
  profile: SwingProfile;
  recommendation: Recommendation;
  rationale: Rationale | null;
  senderNote?: string;
  shareUrl: string;
}): string {
  const { profile, recommendation, rationale, senderNote, shareUrl } = opts;
  const { topHeadsWithStock, topShafts, baseLoft, tourBalls, premiumBalls } = recommendation;

  // The player's name is never put in an email: it comes from the request.
  const playerLine = 'Your fitting recommendation';

  const note = senderNote
    ? `<div style="background:#f7f7f5;border:1px solid #d6d6d2;padding:14px 18px;border-radius:0;margin:20px 0;font-style:italic;color:#141414;font-size:14px;line-height:1.6;">${escapeHtml(
        senderNote
      )}</div>`
    : '';

  // Hide stock-shaft sections when the user opted into aftermarket-only —
  // matches the in-app behaviour in HeadCard. Anything else (stock /
  // no-preference) renders the stock pairing normally.
  const hideStockShafts = profile.shaftPreference === 'aftermarket';

  // Render head recommendations — include every rationale section the
  // in-app accordion shows (whyHead + keyStrength + caution) so the
  // email is a complete record of the fitting rather than a summary.
  const headRows = topHeadsWithStock
    .map((hws, i) => {
      const head = hws.head;
      const recLoft = nearestLoft(head.loftOptions, baseLoft);
      const stockShaft = hws.stockShaft;
      const stockFlexFriendly = stockShaft ? flexLabel(hws.stockFlex) : '';
      const headRat = rationale?.heads?.[i];
      const rankLabel = ['Primary Pick', 'Second Option', 'Third Option'][i] ?? `Option ${i + 1}`;
      const msrpLine = head.msrp
        ? `<span style="font-size:13px;font-weight:600;color:#141414;margin-left:10px;">MSRP $${head.msrp}</span>`
        : '';

      // Build rationale subsections — only render those that exist.
      // Style each with a labelled header so the reader can scan.
      const rationaleSection = (label: string, body: string | undefined): string => {
        if (!body || body.trim().length === 0) return '';
        return `
          <div style="margin-top:14px;">
            <div style="font-size:10px;letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:#545454;margin-bottom:4px;">${label}</div>
            <div style="color:#545454;font-size:14px;line-height:1.6;">${escapeHtml(body)}</div>
          </div>
        `;
      };

      return `
        <table style="width:100%;border-collapse:collapse;border:1px solid #d6d6d2;border-radius:0;overflow:hidden;margin-bottom:18px;">
          <tr style="background:${i === 0 ? '#141414' : '#141414'};color:white;">
            <td style="padding:10px 16px;font-size:11px;letter-spacing:.18em;text-transform:uppercase;font-weight:700;">${rankLabel}</td>
          </tr>
          <tr>
            <td style="padding:18px 20px;">
              <div style="font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#545454;font-weight:600;margin-bottom:4px;">${escapeHtml(head.brand)}</div>
              <div style="font-family:Georgia,serif;font-size:24px;font-weight:700;color:#141414;margin-bottom:12px;">${escapeHtml(head.model)}${msrpLine}</div>
              <div style="display:inline-block;padding:6px 14px;background:#141414;color:white;border-radius:0;font-weight:600;margin-bottom:4px;">
                Recommended Loft: <span style="font-size:18px;">${recLoft}°</span>
              </div>
              ${rationaleSection('Why this head', headRat?.whyHead)}
              ${rationaleSection('Key strength', headRat?.keyStrength)}
              ${rationaleSection('Who it does not suit', headRat?.caution)}
              ${stockShaft && !hideStockShafts
                ? `<div style="background:#f7f7f5;padding:12px 16px;border-radius:0;margin-top:16px;font-size:13px;color:#545454;">
                    <strong style="color:#141414;">Stock shaft:</strong> ${escapeHtml(stockShaft.model)}${stockFlexFriendly ? ` · ${escapeHtml(stockFlexFriendly)} flex` : ''}
                    ${stockShaft.idealFor ? `<div style="margin-top:6px;color:#545454;font-size:12px;line-height:1.5;">${escapeHtml(stockShaft.idealFor)}</div>` : ''}
                  </div>`
                : ''}
            </td>
          </tr>
        </table>
      `;
    })
    .join('');

  // Render aftermarket shafts — include all rationale subsections that
  // the in-app accordion shows (whyShaft + keyStrength + shaftHeadPairing).
  const shaftRows = topShafts
    .map((shaft, i) => {
      const flex = recommendation.speedGuide?.flex ?? 'S';
      const matchFlex = shaft.flexOptions.includes(flex) ? flex : shaft.flexOptions[0] ?? 'S';
      const friendly = flexLabel(matchFlex);
      const shaftRat = rationale?.shafts?.[i];
      const rankLabel = ['Primary Shaft', 'Alt Option', 'Third Option'][i] ?? `Option ${i + 1}`;
      const rationaleSection = (label: string, body: string | undefined): string => {
        if (!body || body.trim().length === 0) return '';
        return `
          <div style="margin-top:10px;">
            <div style="font-size:9px;letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:#545454;margin-bottom:3px;">${label}</div>
            <div style="color:#545454;font-size:13px;line-height:1.6;">${escapeHtml(body)}</div>
          </div>
        `;
      };

      return `
        <table style="width:100%;border-collapse:collapse;border:1px solid #d6d6d2;border-radius:0;margin-bottom:14px;">
          <tr>
            <td style="padding:14px 16px;background:${i === 0 ? '#E8F0E9' : '#f7f7f5'};font-size:11px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:#545454;">${rankLabel}</td>
          </tr>
          <tr>
            <td style="padding:14px 16px;">
              <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#545454;">${escapeHtml(shaft.brand)}</div>
              <div style="font-family:Georgia,serif;font-size:18px;font-weight:700;color:#141414;">${escapeHtml(shaft.model)}</div>
              <div style="font-size:13px;color:#545454;margin-top:6px;"><strong style="color:#141414;">${escapeHtml(friendly)} flex</strong> · ${[`${shaft.weightG}g`, shaft.launchChar && `${escapeHtml(shaft.launchChar)} launch`, shaft.spinChar && `${escapeHtml(shaft.spinChar)} spin`].filter(Boolean).join(' · ')}</div>
              ${rationaleSection('Why this shaft', shaftRat?.whyShaft)}
              ${rationaleSection('Key strength', shaftRat?.keyStrength)}
              ${rationaleSection('Head pairing', shaftRat?.shaftHeadPairing)}
            </td>
          </tr>
        </table>
      `;
    })
    .join('');

  // Render balls
  const ballRows = [...tourBalls, ...premiumBalls]
    .map(
      (ball) => `
        <tr>
          <td style="padding:10px 14px;border-bottom:1px solid #f3f3f1;">
            <span style="display:inline-block;padding:2px 8px;background:${ball.tier === 'tour' ? '#f7f7f5' : '#E8F0E9'};color:${ball.tier === 'tour' ? '#545454' : '#141414'};border-radius:3px;font-size:9px;letter-spacing:.1em;font-weight:700;text-transform:uppercase;margin-right:8px;">${ball.tier}</span>
            <strong style="color:#141414;">${escapeHtml(ball.brand)} ${escapeHtml(ball.model)}</strong>
            <span style="color:#545454;margin-left:8px;">$${ball.msrp}/dz · ${escapeHtml(ball.feel)} feel · ${compressionLabel(ball)} compression</span>
          </td>
        </tr>
      `
    )
    .join('');

  return `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:680px;margin:0 auto;background:white;">
      <!-- Header -->
      <div style="background:#141414;padding:32px;text-align:center;">
        <div style="font-family:Georgia,serif;font-size:28px;font-weight:700;color:white;letter-spacing:-.01em;">fit.golf</div>
        <div style="font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#8a8a86;margin-top:6px;">Driver and shaft fitting you can check</div>
      </div>

      <!-- Body -->
      <div style="padding:32px;">
        <h1 style="font-family:Georgia,serif;font-size:24px;font-weight:700;color:#141414;margin:0 0 8px 0;">${playerLine}</h1>
        <div style="color:#545454;font-size:13px;margin-bottom:20px;">
          ${profile.clubSpeedMph} mph club speed · ${profile.spinCategory} spin profile
        </div>

        ${note}

        ${rationale?.playerSummary
          ? `<div style="background:#f7f7f5;padding:18px 20px;border-radius:0;margin:20px 0;color:#141414;font-size:14px;line-height:1.6;">${escapeHtml(rationale.playerSummary)}</div>`
          : ''}

        ${rationale?.loftRationale
          ? `<div style="background:#E8F0E9;border:1px solid #d6d6d2;padding:14px 18px;border-radius:0;margin:16px 0;font-size:14px;line-height:1.6;color:#141414;">
              <div style="font-size:10px;letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:#141414;margin-bottom:6px;">Why ${baseLoft}° Loft</div>
              ${escapeHtml(rationale.loftRationale)}
            </div>`
          : ''}

        <h2 style="font-family:Georgia,serif;font-size:20px;font-weight:700;color:#141414;margin:28px 0 12px 0;">Driver heads</h2>
        ${headRows}

        <h2 style="font-family:Georgia,serif;font-size:20px;font-weight:700;color:#141414;margin:28px 0 12px 0;">Aftermarket shafts</h2>
        ${shaftRows}

        <h2 style="font-family:Georgia,serif;font-size:20px;font-weight:700;color:#141414;margin:28px 0 12px 0;">Golf balls</h2>
        <table style="width:100%;border-collapse:collapse;border:1px solid #d6d6d2;border-radius:0;overflow:hidden;">
          ${ballRows}
        </table>

        <!-- CTA -->
        <div style="text-align:center;margin:36px 0 16px;">
          <a href="${shareUrl}" style="display:inline-block;padding:14px 28px;background:#141414;color:white;text-decoration:none;border-radius:0;font-size:13px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;">
            Run your own fitting at fit.golf
          </a>
        </div>
      </div>

      <!-- Footer -->
      <div style="background:#141414;color:rgba(255,255,255,0.55);text-align:center;padding:24px;font-size:12px;">
        <div><strong style="color:white;">fit.golf</strong> · Driver and shaft fitting you can check</div>
        <div style="margin-top:6px;font-size:11px;">
          You received this because someone shared their fitting results with you.
        </div>
      </div>
    </div>
  `;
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
    const senderName = cleanName(body.senderName, 40);
    const senderEmail = ((body.senderEmail ?? '') as string).trim().toLowerCase();
    const senderNote = stripLinks(body.senderNote, 1000);
    const ccSelf: boolean = !!body.ccSelf;
    const profile = trustedProfile(body.profile);
    const recommendation = trustedRecommendation(body.recommendation);
    const rationale = (body.rationale ? scrubForEmail(body.rationale) : null) as Rationale | null;
    const sessionId =
      typeof body.sessionId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.sessionId)
        ? body.sessionId
        : undefined;

    if (!profile || !recommendation) {
      return NextResponse.json({ error: 'Missing fitting data.' }, { status: 400 });
    }
    if (recipients.length === 0) {
      return NextResponse.json({ error: 'Please add at least one recipient email.' }, { status: 400 });
    }
    if (recipients.length > 5) {
      return NextResponse.json(
        { error: 'You can share with up to 5 recipients at a time.' },
        { status: 400 }
      );
    }
    for (const r of recipients) {
      if (!isValidEmail(r)) {
        return NextResponse.json({ error: `"${r}" is not a valid email address.` }, { status: 400 });
      }
    }
    if (ccSelf && (!senderEmail || !isValidEmail(senderEmail))) {
      return NextResponse.json(
        { error: 'Please provide your email if you want a copy.' },
        { status: 400 }
      );
    }
    // Shared limits: 10 emails per hour per sender, 3 per day per recipient.
    const recipientLimits = await Promise.all(
      [...recipients, ...(ccSelf ? [senderEmail] : [])].map((r) =>
        checkSharedRateLimit(`email-to:${r}`, 3, 86_400)
      )
    );
    if (!(await checkSharedRateLimit(`share-ip:${ip}`, 10, 3_600)) || recipientLimits.includes(false)) {
      return NextResponse.json(
        { error: 'Too many emails sent recently. Please try again later.' },
        { status: 429 }
      );
    }

    const html = renderEmailHtml({
      profile,
      recommendation,
      rationale,
      senderNote: senderNote || undefined,
      shareUrl: SITE_URL,
    });

    const fromEmail = process.env.REFERRAL_EMAIL_FROM;
    const subjectName = senderName ? ` from ${senderName}` : '';
    const subject = `Your fit.golf recommendation${subjectName}`;

    // Persist a share event (for analytics — not the email content)
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        const kv = await getKv();
        const id = Math.random().toString(36).slice(2, 12);
        await kv.set(
          `share:${id}`,
          JSON.stringify({
            id,
            timestamp: new Date().toISOString(),
            recipientCount: recipients.length,
            ccSelf,
            senderName: senderName || undefined,
            senderEmail: senderEmail || undefined,
            sessionId,
            ipHint: ip,
          }),
          { ex: RETENTION_SECONDS.share }
        );
        await kv.lpush('share:all', id);
      } catch (kvError) {
        console.warn('KV share storage failed (non-fatal):', kvError);
      }
    }

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey || !fromEmail) {
      console.info(`Share submitted, email not configured (${recipients.length} recipient(s))`);
      // Still return success — graceful degradation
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
    console.error('Share API error:', error);
    return NextResponse.json(
      { error: 'Something went wrong sending the email. Please try again.' },
      { status: 500 }
    );
  }
}
