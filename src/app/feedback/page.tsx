import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import FeedbackForm from '@/components/FeedbackForm';
import { FEATURES } from '@/lib/features';

export const metadata: Metadata = {
  title: 'Suggest a Feature',
  description:
    'Share an idea, request a feature, or tell us what would make fit.golf more useful. Every suggestion goes directly to our team.',
  alternates: { canonical: '/feedback' },
  robots: { index: true, follow: true },
};

export default function FeedbackPage() {
  if (!FEATURES.feedback) notFound();
  return (
    <>
      <div className="fit-prose">
        <h1>Suggest a Feature</h1>
        <p className="prose-updated">We read every submission</p>

        <p>
          What would make fit.golf more useful for you? New product categories, smarter
          recommendations, deeper data, an integration we don&apos;t support yet — any idea
          is fair game. Tell us what you&apos;re thinking and why it matters to you.
        </p>

        <p>
          Every submission goes directly to our team. We can&apos;t reply to all of them, but
          we read each one and use them to shape the product roadmap.
        </p>

        <FeedbackForm />
      </div>
    </>
  );
}
