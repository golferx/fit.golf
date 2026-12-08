import { ImageResponse } from 'next/og';

/**
 * The share image (1200×630) for every page: the name, the one-line promise,
 * and the licences, in the site's plain black-on-white. Satori's built-in
 * font is used, so the image renders with no font download.
 */

export const runtime = 'edge';
export const alt = 'fit.golf: driver and shaft fitting you can check';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image() {
  const INK = '#141414';
  const MUTED = '#545454';
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#ffffff',
          color: INK,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
        }}
      >
        <div style={{ display: 'flex', fontSize: 40, fontWeight: 700, borderBottom: `2px solid ${INK}`, paddingBottom: 18 }}>fit.golf</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div style={{ display: 'flex', fontSize: 76, fontWeight: 700, lineHeight: 1.05, letterSpacing: '-0.02em' }}>
            Driver and shaft fitting you can check.
          </div>
          <div style={{ display: 'flex', fontSize: 30, color: MUTED, lineHeight: 1.4 }}>
            Your numbers, the window they are measured against, every pick&apos;s points, and the code that produced them.
          </div>
        </div>
        <div style={{ display: 'flex', fontSize: 24, color: MUTED }}>Free · code AGPL-3.0 · equipment data CC BY-SA 4.0</div>
      </div>
    ),
    { ...size }
  );
}
