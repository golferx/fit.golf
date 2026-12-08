import type { GolfBallEntry } from './types';

/**
 * How a ball's compression is shown: the band, plus the manufacturer's
 * published number when there is one, e.g. "Mid" or "High (102)".
 */
export function compressionLabel(
  ball: Pick<GolfBallEntry, 'compressionBand' | 'compressionPublished'>
): string {
  const band = ball.compressionBand.charAt(0).toUpperCase() + ball.compressionBand.slice(1);
  return ball.compressionPublished ? `${band} (${ball.compressionPublished})` : band;
}
