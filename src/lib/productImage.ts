/**
 * Product photos are manufacturer images, so they live outside this
 * repository (a Vercel Blob store) and the open-source code carries none.
 * Catalog entries keep a path such as "/heads/ping-g440-k.webp"; the site
 * joins it to NEXT_PUBLIC_PRODUCT_IMAGE_BASE. Without that setting (e.g. when
 * you run the code yourself) there is no src, and ProductImage shows its
 * brand-initial placeholder instead.
 */
export function productImageSrc(path?: string | null): string | undefined {
  const base = process.env.NEXT_PUBLIC_PRODUCT_IMAGE_BASE;
  if (!path || !base) return undefined;
  if (/^https?:\/\//.test(path)) return path;
  return base.replace(/\/+$/, '') + (path.startsWith('/') ? path : `/${path}`);
}
