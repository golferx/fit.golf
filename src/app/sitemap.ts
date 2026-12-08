import type { MetadataRoute } from 'next';
import { FEATURES } from '@/lib/features';
import { SITE_URL } from '@/lib/siteMeta';

/** Sitemap for fit.golf. */

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const core: MetadataRoute.Sitemap = [
    { url: SITE_URL, lastModified: now, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${SITE_URL}/privacy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/trademarks`, lastModified: now, changeFrequency: 'yearly', priority: 0.2 },
    ...(FEATURES.feedback
      ? [{ url: `${SITE_URL}/feedback`, lastModified: now, changeFrequency: 'monthly' as const, priority: 0.4 }]
      : []),
    { url: `${SITE_URL}/about`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_URL}/method`, lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
  ];
  const guides: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/guides`, lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    {
      url: `${SITE_URL}/guides/driver-loft-calculator`,
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/guides/shaft-flex-by-swing-speed`,
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.8,
    },
  ];
  // Guides stay off the live sitemap until FEATURES.guides is on; they are
  // still listed in non-production so they can be reviewed.
  const showGuides = FEATURES.guides || process.env.NODE_ENV !== 'production';
  return showGuides ? [...core, ...guides] : core;
}
