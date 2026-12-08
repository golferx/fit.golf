import type { Metadata } from 'next';
import PrivacyPolicyBody from '@/components/legal/PrivacyPolicyBody';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How GolferX, Inc. collects, uses, and shares data on fit.golf, its free golf club fitting tools, including swing and fitting data, emails you choose to give us, analytics, and affiliate links.',
  alternates: { canonical: '/privacy' },
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <>
      <div className="fit-prose">
        <PrivacyPolicyBody />
      </div>
    </>
  );
}
