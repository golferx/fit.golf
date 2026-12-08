'use client';
import { useState, useEffect } from 'react';
import FitterApplyForm from './FitterApplyForm';

type Tab = 'waitlist' | 'nominate' | 'apply';

interface Props {
  open: boolean;
  onClose: () => void;
  prefillZip?: string;
  prefillHandicap?: string;
  prefillSwingSpeed?: number;
  sessionId?: string;
}

export default function FitterModal({
  open,
  onClose,
  prefillZip = '',
  prefillHandicap,
  prefillSwingSpeed,
  sessionId,
}: Props) {
  const [tab, setTab] = useState<Tab>('waitlist');

  // Close on escape key
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="fitter-modal-title">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close modal">×</button>

        <div className="modal-header">
          <div className="modal-section-eyebrow" style={{ marginBottom: 4 }}>Coming Soon</div>
          <h2 id="fitter-modal-title" className="modal-title">fit.golf Fitter Network</h2>
          <p className="modal-sub">
            We&apos;re building a curated network of vetted, independent club fitters. The
            referral service isn&apos;t live yet — but you can help us shape it. Choose what
            applies to you below.
          </p>
        </div>

        {/* Tabs */}
        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'waitlist'}
            className={`modal-tab${tab === 'waitlist' ? ' active' : ''}`}
            onClick={() => setTab('waitlist')}
          >
            Join Waitlist
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'nominate'}
            className={`modal-tab${tab === 'nominate' ? ' active' : ''}`}
            onClick={() => setTab('nominate')}
          >
            Nominate a Fitter
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'apply'}
            className={`modal-tab${tab === 'apply' ? ' active' : ''}`}
            onClick={() => setTab('apply')}
          >
            I&apos;m a Fitter
          </button>
        </div>

        {tab === 'waitlist' && (
          <WaitlistForm
            prefillZip={prefillZip}
            prefillHandicap={prefillHandicap}
            prefillSwingSpeed={prefillSwingSpeed}
            sessionId={sessionId}
          />
        )}
        {tab === 'nominate' && <NominateForm />}
        {tab === 'apply' && (
          <div className="modal-section">
            <h3 className="modal-section-title">Are you a fitter? Join our network.</h3>
            <p className="modal-section-body">
              Tell us about your fitting operation. We&apos;re building a vetted network of
              independent fitters — data-driven, Trackman/Foresight-certified, brand-agnostic.
            </p>
            <FitterApplyForm prefillZip={prefillZip} />
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Waitlist form ──────────────────────────────────────────────
function WaitlistForm({
  prefillZip = '',
  prefillHandicap,
  prefillSwingSpeed,
  sessionId,
}: {
  prefillZip?: string;
  prefillHandicap?: string;
  prefillSwingSpeed?: number;
  sessionId?: string;
}) {
  const [email, setEmail] = useState('');
  const [zip, setZip] = useState(prefillZip);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => setZip(prefillZip), [prefillZip]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          zip,
          handicap: prefillHandicap,
          swingSpeed: prefillSwingSpeed,
          sessionId,
        }),
      });
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) throw new Error('Server error. Please try again.');
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Submission failed');
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className="modal-section">
        <div className="waitlist-success">
          ✓ You&apos;re on the list. We&apos;ll email you when the fitter network launches
          {zip ? ` near ${zip}` : ''}.
        </div>
      </div>
    );
  }

  return (
    <div className="modal-section">
      <h3 className="modal-section-title">Get notified when we launch in your area</h3>
      <p className="modal-section-body">
        Leave your email and zip — we&apos;ll contact you as soon as we have vetted fitters
        available near you. No spam, ever.
      </p>
      <form onSubmit={handleSubmit} className="waitlist-form">
        <div className="form-row">
          <div>
            <label className="form-label">Email address</label>
            <input
              type="email"
              className="form-input"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="form-label">Zip Code</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. 90210"
              value={zip}
              onChange={(e) => setZip(e.target.value)}
              maxLength={10}
              required
            />
          </div>
        </div>
        {error && (
          <div className="error-box mt-4" style={{ marginBottom: 12 }}>
            <p>{error}</p>
          </div>
        )}
        <button
          type="submit"
          className="btn btn-gold"
          disabled={submitting || !email || !zip}
          style={{ width: '100%', justifyContent: 'center' }}
        >
          {submitting ? 'Joining…' : 'Notify me when we launch →'}
        </button>
        <div className="waitlist-privacy">
          We&apos;ll only email you about the fitter network launch. See our{' '}
          <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
        </div>
      </form>
    </div>
  );
}

// ─── Nominate a fitter ──────────────────────────────────────────
function NominateForm() {
  const [fitterName, setFitterName] = useState('');
  const [fitterLocation, setFitterLocation] = useState('');
  const [fitterContact, setFitterContact] = useState('');
  const [whatMakesThemGreat, setWhatMakesThemGreat] = useState('');
  const [nominatorEmail, setNominatorEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/referral', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'nominate-fitter',
          fitterName,
          fitterLocation,
          fitterContact,
          whatMakesThemGreat,
          nominatorEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? 'Submission failed');
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className="modal-section">
        <div className="waitlist-success">
          ✓ Nomination received. Thanks for helping us find great fitters for the network.
        </div>
      </div>
    );
  }

  return (
    <div className="modal-section">
      <h3 className="modal-section-title">Know a great fitter? Nominate them.</h3>
      <p className="modal-section-body">
        Tell us about a fitter you trust — we&apos;ll reach out to see if they&apos;d be a
        good fit for the network. You&apos;re helping build the standard.
      </p>
      <form onSubmit={handleSubmit} className="waitlist-form">
        <div className="form-row">
          <div>
            <label className="form-label">Fitter / Shop Name</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Smith Custom Fitting"
              value={fitterName}
              onChange={(e) => setFitterName(e.target.value)}
              required
              maxLength={200}
            />
          </div>
          <div>
            <label className="form-label">Location <span>— city, state or zip</span></label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Austin, TX or 78701"
              value={fitterLocation}
              onChange={(e) => setFitterLocation(e.target.value)}
              required
              maxLength={200}
            />
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <label className="form-label">How to reach them <span>— optional</span></label>
          <input
            type="text"
            className="form-input"
            placeholder="Website, email, phone, Instagram, etc."
            value={fitterContact}
            onChange={(e) => setFitterContact(e.target.value)}
            maxLength={400}
          />
        </div>
        <div style={{ marginTop: 12 }}>
          <label className="form-label">What makes them great? <span>— optional</span></label>
          <textarea
            className="form-input"
            placeholder="Launch monitor brand, certifications, years of experience, what sets them apart…"
            value={whatMakesThemGreat}
            onChange={(e) => setWhatMakesThemGreat(e.target.value)}
            rows={3}
            maxLength={1000}
          />
        </div>
        <div style={{ marginTop: 12 }}>
          <label className="form-label">Your email <span>— optional, if we need to follow up</span></label>
          <input
            type="email"
            className="form-input"
            placeholder="you@example.com"
            value={nominatorEmail}
            onChange={(e) => setNominatorEmail(e.target.value)}
            maxLength={200}
          />
        </div>
        {error && (
          <div className="error-box mt-4" style={{ marginBottom: 12 }}>
            <p>{error}</p>
          </div>
        )}
        <button
          type="submit"
          className="btn btn-gold"
          disabled={submitting || !fitterName || !fitterLocation}
          style={{ width: '100%', justifyContent: 'center', marginTop: 16 }}
        >
          {submitting ? 'Submitting…' : 'Submit Nomination →'}
        </button>
      </form>
    </div>
  );
}

// FitterApplyForm is now imported from a shared component
// (used here in the modal AND on the /about page).
