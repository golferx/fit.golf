/** @type {import('next').NextConfig} */
const nextConfig = {
  // Body size limits for App Router are set via route segment config
  // in each API route file (see src/app/api/extract/route.ts)

  // Product photos are served from our Vercel Blob store (see
  // src/lib/productImage.ts), not from this repository.
  images: {
    remotePatterns: [{ protocol: 'https', hostname: '*.public.blob.vercel-storage.com' }],
  },

  // The old "how it works & what's open" page is now the method page.
  async redirects() {
    return [{ source: '/open', destination: '/method#open', permanent: true }];
  },
};

module.exports = nextConfig;
