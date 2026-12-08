/**
 * Structured data (JSON-LD) for search engines.
 * Emits Organization, WebSite, and WebApplication schemas so Google
 * can understand what this site is and unlock rich search features
 * (brand panel, sitelinks search box, app card, etc.).
 *
 * This is a server component — JSON-LD is rendered in the HTML at
 * build/request time, not injected client-side.
 */

interface Props {
  siteUrl: string;
  description: string;
}

export default function JsonLd({ siteUrl, description }: Props) {
  const organization = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${siteUrl}#organization`,
    name: 'fit.golf',
    url: siteUrl,
    logo: `${siteUrl}/icon.svg`,
    description,
    foundingDate: '2026',
    sameAs: [
      // Add social profile URLs as they come online.
    ],
    contactPoint: {
      '@type': 'ContactPoint',
      email: 'info@golferx.io',
      contactType: 'customer support',
      availableLanguage: ['English'],
    },
  };

  const website = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl}#website`,
    url: siteUrl,
    name: 'fit.golf',
    description,
    publisher: { '@id': `${siteUrl}#organization` },
    inLanguage: 'en-US',
  };

  const webApplication = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'fit.golf — Open-Source Golf Club Fitting',
    url: siteUrl,
    applicationCategory: 'SportsApplication',
    applicationSubCategory: 'Golf Club Fitting',
    operatingSystem: 'Any',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    description,
    provider: { '@id': `${siteUrl}#organization` },
    featureList: [
      'Online driver fitting',
      'Golf shaft recommendations',
      'Golf ball recommendations',
      'Launch monitor data analysis',
      'Loft optimization',
      'Spin analysis',
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organization) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(website) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webApplication) }}
      />
    </>
  );
}
