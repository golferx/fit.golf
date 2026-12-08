import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Compare two shafts',
  description: 'Put any two driver shafts side by side: weight, torque, tip and the differences you would expect from switching, from the same rules as the shaft fit.',
  alternates: { canonical: '/shafts/compare' },
};

export default function CompareLayout({ children }: { children: React.ReactNode }) {
  return children;
}
