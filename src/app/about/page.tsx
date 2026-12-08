import type { Metadata } from 'next';
import { REPO_URL } from '@/lib/siteMeta';

export const metadata: Metadata = {
  title: 'About',
  description:
    'fit.golf is a free driver, shaft and top-of-bag fitting from GolferX. It shows your numbers, the window they are measured against, and the code that ranks every club the same way.',
  alternates: { canonical: '/about' },
  robots: { index: true, follow: true },
};

export default function AboutPage() {
  return (
    <main className="fit-prose">
      <h1>About fit.golf</h1>
      <p>
        fit.golf fits a driver, a shaft and the top of your bag from your launch-monitor numbers, or from your answers when you
        don&rsquo;t have any. It shows the window your numbers are measured against, every pick&rsquo;s points and place, and the
        code that produced them. Free, no account.
      </p>
      <p>
        It is made by <a href="https://golferx.io" rel="noopener">GolferX, Inc.</a> and paid for by affiliate links: when you buy
        through one, we earn a commission. Ranking is agnostic to brand, price and influence. It comes from your numbers, with a
        small, capped nudge from how golfers with numbers like yours rated their fittings.
      </p>
      <p>
        The code is public on <a href={REPO_URL}>GitHub</a> under AGPL-3.0, and the equipment data under CC BY-SA 4.0. The
        pooled fitting data the engine learns from stays private and carries no name, email or account. The{' '}
        <a href="/method">method page</a> shows each step and the code behind it.
      </p>
      <p>A website is not an in-person fitting. Use it to arrive with better questions and better numbers.</p>
      <p>
        Questions: <a href="mailto:info@golferx.io">info@golferx.io</a>
      </p>
    </main>
  );
}
