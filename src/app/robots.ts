import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/siteMeta';

/** robots.txt for fit.golf. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // API routes are endpoints, not content; /fitting-insights is
        // owner-only.
        disallow: ['/api/', '/fitting-insights'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
