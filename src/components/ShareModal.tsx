'use client';
import { useState, useEffect } from 'react';
import type { SwingProfile, Recommendation, Rationale } from '@/lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  profile: SwingProfile;
  recommendation: Recommendation;
  rationale: Rationale | null;
  sessionId?: string;
}

export default function ShareModal({
  open,
  onClose,
  profile,
  recommendation,
  rationale,
  sessionId,
}: Props) {
  const [recipients, setRecipients] = useState('');
  const [senderName, setSenderName] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [senderNote, setSenderNote] = useState('');
  const [ccSelf, setCcSelf] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ count: number; warning?: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  // Reset on close
  useEffect(() => {
    if (!open) {
      setError(null);
      setSuccess(null);
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients,
          senderName,
          senderEmail,
          senderNote,
          ccSelf,
          profile,
          recommendation,
          rationale,
          sessionId,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Send failed');
      setSuccess({ count: data.recipientCount ?? 0, warning: data.warning });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  const recipientCount = recipients
    .split(/[,\s;]+/)
    .map((s) => s.trim())
    .filter(Boolean).length;

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close modal">
          ×
        </button>

        <div className="modal-header">
          <h2 id="share-modal-title" className="modal-title">Email this result</h2>
          <p className="modal-sub">
            Send the result to yourself, your fitter or a friend: the head, shaft and ball picks with their points.
          </p>
        </div>

        {success ? (
          <div className="modal-section">
            <div className="waitlist-success">
              Sent to {success.count} recipient{success.count === 1 ? '' : 's'}.
              {success.warning ? (
                <div style={{ fontSize: 12, marginTop: 8, opacity: 0.8 }}>{success.warning}</div>
              ) : null}
            </div>
            <button
              className="btn btn-outline"
              onClick={onClose}
              style={{ marginTop: 16, width: '100%', justifyContent: 'center' }}
            >
              Close
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="modal-section">
            <div style={{ marginBottom: 16 }}>
              <label className="form-label">Recipient email(s) <span>— up to 5, separated by commas</span></label>
              <input
                type="text"
                className="form-input"
                placeholder="fitter@example.com, friend@example.com"
                value={recipients}
                onChange={(e) => setRecipients(e.target.value)}
                required
              />
              {recipientCount > 0 && (
                <div className="form-hint" style={{ marginTop: 4 }}>
                  {recipientCount} recipient{recipientCount === 1 ? '' : 's'}
                </div>
              )}
            </div>

            <div className="form-row">
              <div>
                <label className="form-label">Your name <span>— optional</span></label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Alex"
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  maxLength={80}
                />
              </div>
              <div>
                <label className="form-label">Your email <span>— optional</span></label>
                <input
                  type="email"
                  className="form-input"
                  placeholder="you@example.com"
                  value={senderEmail}
                  onChange={(e) => setSenderEmail(e.target.value)}
                  maxLength={320}
                />
              </div>
            </div>

            <div style={{ marginTop: 16 }}>
              <label className="form-label">Note <span>— optional, included in the email</span></label>
              <textarea
                className="form-input"
                placeholder="The fitting result I mentioned."
                value={senderNote}
                onChange={(e) => setSenderNote(e.target.value)}
                rows={3}
                maxLength={1000}
              />
            </div>

            <label
              className="consent-row"
              style={{ marginTop: 16, opacity: senderEmail ? 1 : 0.5 }}
            >
              <input
                type="checkbox"
                className="consent-check"
                checked={ccSelf}
                onChange={(e) => setCcSelf(e.target.checked)}
                disabled={!senderEmail}
              />
              <span className="consent-text">
                Send me a copy {senderEmail ? '' : '(add your email above first)'}
              </span>
            </label>

            {error && (
              <div className="error-box" style={{ marginTop: 16 }}>
                <p>{error}</p>
              </div>
            )}

            <div className="btn-row" style={{ marginTop: 20 }}>
              <button type="button" className="btn btn-outline" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-gold"
                disabled={submitting || !recipients}
                style={{ flex: 1, justifyContent: 'center' }}
              >
                {submitting ? 'Sending …' : 'Send'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
