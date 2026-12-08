'use client';
import { useState } from 'react';

export default function FeedbackForm() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const canSubmit = email.trim() && message.trim().length >= 10 && !submitting;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), message: message.trim() }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Submission failed.');
      setSuccess(true);
      setEmail('');
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className="waitlist-success" style={{ marginTop: 32 }}>
        ✓ Got it — thanks for the suggestion. We&apos;ll review it and may reach out if we
        have follow-up questions.
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} style={{ marginTop: 32 }}>
      <div style={{ marginBottom: 18 }}>
        <label className="form-label">Your email</label>
        <input
          type="email"
          className="form-input"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          maxLength={320}
        />
      </div>

      <div style={{ marginBottom: 18 }}>
        <label className="form-label">Your idea</label>
        <textarea
          className="form-input"
          placeholder="What would make fit.golf more useful for you? Be as specific as you'd like."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          rows={6}
          minLength={10}
          maxLength={5000}
          style={{ minHeight: 140 }}
        />
        <div className="form-hint" style={{ marginTop: 6 }}>
          {message.length} / 5000 characters
        </div>
      </div>

      {error && (
        <div className="error-box" style={{ marginBottom: 16 }}>
          <p>{error}</p>
        </div>
      )}

      <button
        type="submit"
        className="btn btn-gold"
        disabled={!canSubmit}
        style={{ width: '100%', justifyContent: 'center' }}
      >
        {submitting ? 'Sending…' : 'Submit Feedback →'}
      </button>

      <div className="waitlist-privacy" style={{ marginTop: 16 }}>
        Your email is used only to follow up on your suggestion. See our{' '}
        <a href="/privacy" target="_blank" rel="noopener noreferrer">
          Privacy Policy
        </a>
        .
      </div>
    </form>
  );
}
