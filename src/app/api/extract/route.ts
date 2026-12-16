import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { classifySpin, getSpeedBand, TYPICAL_SMASH } from '@/lib/fittingEngine';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { AI_EFFORT, AI_MAX_TOKENS, AI_MODEL } from '@/lib/aiModel';
import type { SwingProfile } from '@/lib/types';

// App Router route segment config — replaces Pages Router api.bodyParser
export const maxDuration = 60; // seconds
export const dynamic = 'force-dynamic';

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

// Lazy-init so the module doesn't crash if the key is missing at import time
let _client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

const EXTRACT_SYSTEM_PROMPT = `You are a launch monitor data extraction assistant. Extract swing metrics from launch monitor reports — PDFs, screenshots, or photos — and return them as structured JSON. You handle reports from Trackman, Foresight, FlightScope, SkyTrak, Garmin, Rapsodo, Uneekor, Mevo, and other launch monitors.

Return ONLY valid JSON with no markdown fences or extra text. Use this exact schema:
{"playerName":string,"clubSpeedMph":number,"ballSpeedMph":number,"clubPathDeg":number,"faceAngleDeg":number,"attackAngleDeg":number,"backspinRpm":number,"sidespinRpm":number,"sidespinDir":"L"|"R"|"","launchAngleDeg":number,"landingAngleDeg":number,"apexFt":number,"dexterity":"Right Handed"|"Left Handed","smashFactor":number}

CRITICAL — Attack Angle vs Launch Angle are DIFFERENT metrics:
- attackAngleDeg = the angle the CLUB HEAD travels relative to the ground at impact (a club-delivery measurement). Positive = upswing, negative = downswing. Typically -5° to +5°.
- launchAngleDeg = the initial angle the BALL leaves the face relative to the ground (a ball-flight measurement). Always positive for any reasonable shot. Typically 8° to 18° for drivers.
- They are RELATED but DISTINCT. Many reports show only one. NEVER substitute one for the other. If a report shows attack angle but does NOT show launch angle (common in Trackman 'Combine' or club-delivery reports), set launchAngleDeg to null. If it shows launch angle but not attack angle, set attackAngleDeg to null. NEVER write 0 for a value the report doesn't show — 0 is a real measurement (a perfectly neutral/level delivery), null means absent.
- Look for these labels carefully: 'Attack Angle' / 'Attack Ang.' / 'AoA' for attack angle, and 'Launch Angle' / 'Launch Ang.' / 'Launch' (with degree symbol) for launch angle.
- Do NOT infer one from the other.

Ball-flight shape (null when the report doesn't show it; never 0):
- landingAngleDeg = the angle the ball descends at landing ('Land. Angle', 'Landing Angle', 'Descent Angle'). Typically 30° to 45° for drivers.
- apexFt = peak height of the flight ('Height', 'Max Height', 'Peak Height', 'Apex') in FEET: multiply yards by 3, metres by 3.281.

Other rules:
- Extract averages across all shots for the primary club tested
- sidespinRpm: magnitude only (positive number); put direction letter in sidespinDir
- If clubPathDeg/faceAngleDeg not available (e.g. Foresight reports), set both to 999
- smashFactor: ballSpeed divided by clubSpeed, or 0 if not calculable
- Missing numbers = 0, missing strings = "Unknown", dexterity defaults to "Right Handed"`;

export async function POST(req: NextRequest) {
  try {
    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json(
        { error: 'Service configuration error. Please contact support.' },
        { status: 503 }
      );
    }

    // Rate limit: 10 requests per minute per IP
    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 10, 60_000)) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a moment and try again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    // Accepts any launch-monitor report the LLM can read: a PDF, or a
    // screenshot/photo (PNG/JPEG/WebP). `pdfBase64` is kept for back-compat.
    const fileBase64: unknown = body.fileBase64 ?? body.pdfBase64;
    const mediaType: string = typeof body.mediaType === 'string' ? body.mediaType : 'application/pdf';

    if (!fileBase64 || typeof fileBase64 !== 'string') {
      return NextResponse.json({ error: 'No file data provided' }, { status: 400 });
    }

    const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
    const isPdf = mediaType === 'application/pdf';
    const isImage = (IMAGE_TYPES as readonly string[]).includes(mediaType);
    if (!isPdf && !isImage) {
      return NextResponse.json(
        { error: 'Unsupported file type. Upload a PDF or an image (PNG, JPEG, or WebP).' },
        { status: 400 }
      );
    }

    // Size guard (base64 is ~33% larger than raw bytes). Claude caps images at 5 MB.
    const maxBytes = isPdf ? MAX_PDF_BYTES : 5 * 1024 * 1024;
    const estimatedBytes = (fileBase64.length * 3) / 4;
    if (estimatedBytes > maxBytes) {
      return NextResponse.json(
        { error: isPdf ? 'PDF too large. Please upload a file under 10 MB.' : 'Image too large. Please upload one under 5 MB.' },
        { status: 413 }
      );
    }

    const mediaBlock = isPdf
      ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: fileBase64 } }
      : { type: 'image' as const, source: { type: 'base64' as const, media_type: mediaType as (typeof IMAGE_TYPES)[number], data: fileBase64 } };

    const client = getClient();
    const response = await client.messages.create({
      model: AI_MODEL,
      max_tokens: AI_MAX_TOKENS,
      output_config: AI_EFFORT,
      system: [
        {
          type: 'text',
          text: EXTRACT_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [
        {
          role: 'user',
          content: [
            mediaBlock,
            {
              type: 'text',
              text: 'Extract the swing metrics from this launch monitor report.',
            },
          ],
        },
      ],
    });

    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => (b as { type: 'text'; text: string }).text)
      .join('');

    const clean = text.replace(/```json|```/g, '').trim();

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(clean);
    } catch {
      return NextResponse.json(
        { error: 'Could not parse swing data from the PDF. Please ensure it is a valid launch monitor report.' },
        { status: 422 }
      );
    }

    // Derive club speed from ball speed if missing
    if ((!parsed.clubSpeedMph || parsed.clubSpeedMph === 0) && parsed.ballSpeedMph) {
      parsed.clubSpeedMph = Math.round((parsed.ballSpeedMph as number) / TYPICAL_SMASH);
      parsed.speedDerived = true;
    }

    if (!parsed.clubSpeedMph || parsed.clubSpeedMph === 0) {
      return NextResponse.json(
        { error: 'No club speed or ball speed found. Please upload a valid driver fitting report.' },
        { status: 422 }
      );
    }

    // Derive smash factor
    if (parsed.ballSpeedMph && parsed.clubSpeedMph) {
      parsed.smashFactor = Math.round(((parsed.ballSpeedMph as number) / (parsed.clubSpeedMph as number)) * 100) / 100;
    }

    // Sanity check: Attack angle and Launch angle are different metrics.
    // Attack angle is typically -5° to +5°. Launch angle is typically 8° to 18°.
    // If Claude returned identical values OR a launch angle in the attack-angle
    // range (e.g. negative, or under 5°), it likely confused the two — null
    // the launch angle so the UI shows "not available" rather than a wrong number.
    const attack = parsed.attackAngleDeg as number | undefined;
    const launch = parsed.launchAngleDeg as number | undefined;
    if (typeof launch === 'number' && launch !== 0) {
      const looksLikeAttack = launch < 5 || (typeof attack === 'number' && attack !== 0 && attack === launch);
      if (looksLikeAttack) {
        parsed.launchAngleDeg = 0;
      }
    }

    // Descent and apex: keep only plausible driver values; anything else is a
    // misread, and an absent number beats a wrong one.
    const landing = parsed.landingAngleDeg;
    const landingAngleDeg = typeof landing === 'number' && landing >= 15 && landing <= 60 ? landing : undefined;
    const apex = parsed.apexFt;
    const apexHeightFt = typeof apex === 'number' && apex >= 20 && apex <= 250 ? apex : undefined;

    // Derive fitting flags
    const clubPath = parsed.clubPathDeg as number;
    const faceAngle = parsed.faceAngleDeg as number;
    const sidespinRpm = parsed.sidespinRpm as number;
    const sidespinDir = parsed.sidespinDir as string;
    const dex = (parsed.dexterity as string) ?? 'Right Handed';
    const isRighty = dex === 'Right Handed';

    // Draw bias: a right-handed slicer has open face / out-to-in path (negative values),
    // sidespin goes right. A left-handed slicer is the mirror image.
    const needsDrawBias = isRighty
      ? (clubPath !== 999 && clubPath < -3) ||
        (faceAngle !== 999 && faceAngle < -3) ||
        (sidespinDir === 'R' && sidespinRpm > 300)
      : (clubPath !== 999 && clubPath > 3) ||
        (faceAngle !== 999 && faceAngle > 3) ||
        (sidespinDir === 'L' && sidespinRpm > 300);

    // Fade bias (mirror of draw): a hooker has closed face / in-to-out path
    // and sidespin in the opposite direction of a slicer
    const needsFadeBias = isRighty
      ? (clubPath !== 999 && clubPath > 3) ||
        (faceAngle !== 999 && faceAngle > 3) ||
        (sidespinDir === 'L' && sidespinRpm > 300)
      : (clubPath !== 999 && clubPath < -3) ||
        (faceAngle !== 999 && faceAngle < -3) ||
        (sidespinDir === 'R' && sidespinRpm > 300);

    const speed = parsed.clubSpeedMph as number;
    const spin = parsed.backspinRpm as number;
    const spinCategory = classifySpin(spin, speed, typeof parsed.attackAngleDeg === 'number' ? parsed.attackAngleDeg : undefined);

    const profile: SwingProfile = {
      source: 'pdf',
      playerName: parsed.playerName as string,
      clubSpeedMph: speed,
      ballSpeedMph: parsed.ballSpeedMph as number,
      smashFactor: parsed.smashFactor as number,
      launchAngleDeg: parsed.launchAngleDeg as number,
      landingAngleDeg,
      apexHeightFt,
      backspinRpm: parsed.backspinRpm as number,
      sidespinRpm: parsed.sidespinRpm as number,
      sidespinDir: parsed.sidespinDir as 'L' | 'R' | '',
      attackAngleDeg: parsed.attackAngleDeg as number,
      clubPathDeg: parsed.clubPathDeg as number,
      faceAngleDeg: parsed.faceAngleDeg as number,
      dexterity: (parsed.dexterity as 'Right Handed' | 'Left Handed') ?? 'Right Handed',
      speedDerived: parsed.speedDerived as boolean,
      needsDrawBias,
      needsFadeBias,
      spinCategory,
    };

    return NextResponse.json({ profile });
  } catch (error) {
    console.error('Extract API error:', error);

    // Surface Anthropic-specific errors to the user
    const apiError = error as { status?: number; error?: { error?: { message?: string } } };
    if (apiError?.status === 400 && apiError?.error?.error?.message?.includes('credit balance')) {
      return NextResponse.json(
        { error: 'The AI service is temporarily unavailable. Please try again later.' },
        { status: 503 }
      );
    }
    if (apiError?.status === 429) {
      return NextResponse.json(
        { error: 'The AI service is experiencing high demand. Please wait a moment and try again.' },
        { status: 503 }
      );
    }

    return NextResponse.json(
      { error: 'Internal server error. Please try again.' },
      { status: 500 }
    );
  }
}
