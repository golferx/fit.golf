import type { Metadata, Viewport } from 'next';
import { Analytics } from '@vercel/analytics/next';
import ClientProviders from '@/components/ClientProviders';
import AnalyticsInit from '@/components/AnalyticsInit';
import { Source_Serif_4, Source_Code_Pro } from 'next/font/google';
import { SiteHeader, SiteFooter } from '@/components/blocks/Shell';
import { SITE_URL, SITE_DESCRIPTION as DESCRIPTION } from '@/lib/siteMeta';
import './globals.css';
import '../styles/forms.css';
import '../styles/shaft.css';
import '../styles/bag.css';
import '../styles/result.css';
import '../styles/pages.css';

// Self-hosted at build time: no request to Google from a visitor's browser.
const serif = Source_Serif_4({ subsets: ['latin'], axes: ['opsz'], variable: '--font-serif', display: 'swap' });
const mono = Source_Code_Pro({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  title: {
    default: 'fit.golf: driver and shaft fitting you can check',
    template: '%s | fit.golf',
  },
  description: DESCRIPTION,
  metadataBase: new URL(SITE_URL),
  alternates: { canonical: '/' },
  keywords: [
    'open-source club fitting',
    'open source golf club fitting',
    'brand-neutral club fitting',
    'online club fitting',
    'online golf club fitting',
    'golf club fitting online',
    'virtual club fitting',
    'free club fitting',
    'online driver fitting',
    'golf driver fitting',
    'online shaft fitting',
    'golf shaft fitting',
    'golf ball fitting',
    'launch monitor fitting',
    'golf club fitter',
    'driver recommendations',
    '2026 drivers',
    'fit.golf',
  ],
  applicationName: 'fit.golf',
  openGraph: {
    title: 'fit.golf: driver and shaft fitting you can check',
    description: DESCRIPTION,
    url: SITE_URL,
    siteName: 'fit.golf',
    // Image deliberately omitted here — Next 14 auto-resolves
    // `src/app/opengraph-image.tsx` (dynamic 1200×630 PNG) for every
    // route. Pages that need a custom card can add their own
    // opengraph-image.tsx in their route directory.
    type: 'website',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    // Title/description deliberately NOT pinned here — Next derives them from
    // each page's resolved title/description, so every page's card matches
    // the page.
    // Image omitted — Next auto-uses opengraph-image.tsx (per-segment) too.
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${mono.variable}`}>
      <body>
        <AnalyticsInit />
        <ClientProviders>
          <div className="fit-page">
            <SiteHeader />
            <div className="fit-content">{children}</div>
            <SiteFooter />
          </div>
        </ClientProviders>
        <Analytics />
      </body>
    </html>
  );
}
