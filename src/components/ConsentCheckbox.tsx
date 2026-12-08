'use client';

interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export default function ConsentCheckbox({ checked, onChange }: Props) {
  return (
    <label className="consent-row">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="consent-check"
      />
      <span className="consent-text">
        I agree to the{' '}
        <a href="/privacy" target="_blank" rel="noopener noreferrer">
          Privacy Policy
        </a>{' '}
        and{' '}
        <a href="/terms" target="_blank" rel="noopener noreferrer">
          Terms of Service
        </a>
        , and understand that measurements from multi-session launch-monitor
        reports I import are added, without my name, email, account or session
        ID, to an anonymized dataset that GolferX may keep and use to improve its
        services and, only in aggregated or derived form, for its products and
        commercial offerings — never as my individual records, and never shared
        in a way that identifies me.
      </span>
    </label>
  );
}
