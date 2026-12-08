import type { Metadata } from 'next';
import TrademarksBody from '@/components/legal/TrademarksBody';

export const metadata: Metadata = {
  title: 'Trademark Policy',
  description:
    'How the fit.golf and GolferX names may be used, including by people who run their own copy of the open-source code.',
  alternates: { canonical: '/trademarks' },
  robots: { index: true, follow: true },
};

export default function TrademarksPage() {
  return (
    <div className="fit-prose">
      <TrademarksBody />
    </div>
  );
}
