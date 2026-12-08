'use client';
import { useState } from 'react';

interface Props {
  prefillZip?: string;
}

/**
 * Fitter application form, shown in the FitterModal. Submits to
 * /api/referral with the 'fitter-apply' type, which forwards to
 * REFERRAL_EMAIL_TO.
 */
export default function FitterApplyForm({ prefillZip }: Props) {
  const [contactName, setContactName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [location, setLocation] = useState('');
  const [zip, setZip] = useState(prefillZip ?? '');
  const [launchMonitor, setLaunchMonitor] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const canSubmit =
    contactName && businessName && email && location && zip && launchMonitor;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/referral', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'fitter-apply',
          contactName,
          businessName,
          email,
          phone,
          website,
          location,
          zip,
          launchMonitor,
          description,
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
      <div className="waitlist-success">
        ✓ Thanks, {contactName.split(' ')[0] || 'friend'}. We&apos;ll be in touch as we build
        out the network.
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="waitlist-form">
      <div className="form-row">
        <div>
          <label className="form-label">Your Name</label>
          <input type="text" className="form-input" value={contactName} onChange={(e) => setContactName(e.target.value)} required maxLength={120} />
        </div>
        <div>
          <label className="form-label">Business Name</label>
          <input type="text" className="form-input" value={businessName} onChange={(e) => setBusinessName(e.target.value)} required maxLength={200} />
        </div>
      </div>
      <div className="form-row" style={{ marginTop: 12 }}>
        <div>
          <label className="form-label">Email</label>
          <input type="email" className="form-input" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={200} />
        </div>
        <div>
          <label className="form-label">Phone <span>— optional</span></label>
          <input type="tel" className="form-input" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="form-label">Website <span>— optional</span></label>
        <input type="text" className="form-input" placeholder="https://…" value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={300} />
      </div>
      <div className="form-row" style={{ marginTop: 12 }}>
        <div>
          <label className="form-label">Location <span>— city, state</span></label>
          <input type="text" className="form-input" placeholder="e.g. Austin, TX" value={location} onChange={(e) => setLocation(e.target.value)} required maxLength={200} />
        </div>
        <div>
          <label className="form-label">Zip Code</label>
          <input type="text" className="form-input" placeholder="e.g. 78701" value={zip} onChange={(e) => setZip(e.target.value)} required maxLength={12} />
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="form-label">Launch Monitor</label>
        <select className="form-input" value={launchMonitor} onChange={(e) => setLaunchMonitor(e.target.value)} required>
          <option value="">Select…</option>
          <option value="Trackman 4">Trackman 4</option>
          <option value="Trackman iO">Trackman iO</option>
          <option value="Foresight GCQuad">Foresight GCQuad</option>
          <option value="Foresight GC3">Foresight GC3</option>
          <option value="Full Swing KIT">Full Swing KIT</option>
          <option value="Uneekor EYE XO / QED">Uneekor EYE XO / QED</option>
          <option value="FlightScope X3">FlightScope X3</option>
          <option value="Mevo+">Mevo+</option>
          <option value="Other">Other</option>
        </select>
      </div>
      <div style={{ marginTop: 12 }}>
        <label className="form-label">Brief description of your fitting services <span>— optional</span></label>
        <textarea
          className="form-input"
          placeholder="Certifications, shaft inventory, specialties, years of experience, etc."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          maxLength={1500}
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
        disabled={submitting || !canSubmit}
        style={{ width: '100%', justifyContent: 'center', marginTop: 16 }}
      >
        {submitting ? 'Submitting…' : 'Apply to Join →'}
      </button>
    </form>
  );
}
