import type { Metadata } from 'next';
import TermsBody from '@/components/legal/TermsBody';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description:
    'Terms of service and affiliate disclosure for fit.golf, operated by GolferX, Inc., including FTC affiliate compliance and open-source/open-data licensing.',
  alternates: { canonical: '/terms' },
  robots: { index: true, follow: true },
};

export default function TermsPage() {
  return (
    <>
      <div className="fit-prose">
        <TermsBody />
      </div>
    </>
  );
}
