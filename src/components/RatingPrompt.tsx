'use client';
import { useState } from 'react';
import { track } from '@/lib/analytics';

interface Props {
  sessionId?: string;
  /** The #1 recommended head id — the rating is about this pick. */
  headId: string;
  cohortKey?: string;
}

type Step = 'ask' | 'purchase' | 'done';

/**
 * Post-fitting outcome rating. The explicit "was this helpful?" satisfaction
 * signal the crowdsourcing prior learns from (alongside shop clicks + Awin
 * conversions). Posts a single record to /api/rating, bound to the anonymous
 * session + the recommended head.
 */
export default function RatingPrompt({ sessionId, headId, cohortKey }: Props) {
  const [step, setStep] = useState<Step>('ask');

  const postRating = async (helpful: boolean, purchased?: boolean) => {
    track('fitting_rated', { helpful, purchased: !!purchased, head_id: headId });
    try {
      await fetch('/api/rating', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, headId, cohortKey, helpful, purchased }),
      });
    } catch {
      // Best-effort — never block the UI on the rating write.
    }
  };

  // "No" records immediately and finishes. "Yes" defers the write until the
  // purchase follow-up so we store one complete record per user.
  const onHelpful = (helpful: boolean) => {
    if (helpful) {
      setStep('purchase');
    } else {
      postRating(false);
      setStep('done');
    }
  };

  const onPurchase = (purchased: boolean) => {
    postRating(true, purchased);
    setStep('done');
  };

  if (step === 'done') {
    return (
      <p className="fit-meta" role="status">
        Thanks. Ratings like yours feed the crowd data the engine learns from.
      </p>
    );
  }

  if (step === 'purchase') {
    return (
      <div className="fit-row">
        <span>Did you buy, or do you plan to buy, this driver?</span>
        <button type="button" className="fit-button fit-button-small" onClick={() => onPurchase(true)}>Yes</button>
        <button type="button" className="fit-button fit-button-small" onClick={() => onPurchase(false)}>Not yet</button>
      </div>
    );
  }

  return (
    <div className="fit-row">
      <span>Was this useful?</span>
      <button type="button" className="fit-button fit-button-small" onClick={() => onHelpful(true)}>Yes</button>
      <button type="button" className="fit-button fit-button-small" onClick={() => onHelpful(false)}>No</button>
    </div>
  );
}
