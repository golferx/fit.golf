/**
 * A same-site path that is safe to redirect to (e.g. after an OAuth
 * round-trip), or '/' when the input could leave the site. Rejects
 * protocol-relative paths ('//evil.com'), backslash tricks ('/\evil.com'),
 * control characters, and anything that resolves to another origin.
 */
export function safeReturnPath(raw: string | null | undefined, origin: string): string {
  if (!raw || raw.length > 500) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  if (/[\u0000-\u001f\u007f]/.test(raw)) return '/';
  try {
    const target = new URL(raw, origin);
    if (target.origin !== new URL(origin).origin) return '/';
    return target.pathname + target.search + target.hash;
  } catch {
    return '/';
  }
}
