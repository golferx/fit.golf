import { createHash, timingSafeEqual } from 'crypto';

/** Constant-time secret compare. Hash-then-compare avoids leaking length and
 *  avoids timingSafeEqual throwing on unequal-length buffers. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** True when the request carries `Authorization: Bearer <secret>`. */
export function hasBearer(req: Request, secret: string): boolean {
  const header = req.headers.get('authorization') ?? '';
  return header.startsWith('Bearer ') && safeEqual(header.slice('Bearer '.length), secret);
}
