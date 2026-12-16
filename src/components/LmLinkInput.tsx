'use client';

import { useState } from 'react';
import { LmImportResult, useLmImport } from '@/components/LmImport';
import type { LMPrefill } from '@/lib/lmImport';

interface Props {
  onApply: (p: LMPrefill) => void;
  tool: string;
  /** The tool's ConsentCheckbox state. Nothing is contributed until it is true. */
  consent: boolean;
}

/** Paste a launch-monitor report LINK (TrackMan today) to fill the form. */
export default function LmLinkInput({ onApply, tool, consent }: Props) {
  const [url, setUrl] = useState('');
  const lm = useLmImport({
    onApply: (p) => { onApply(p); setUrl(''); },
    tool,
    consent,
  });

  function go() {
    const u = url.trim();
    if (u) void lm.run({ url: u });
  }

  return (
    <div className="lm-link">
      <div className="lm-link-row">
        <input
          className="form-input lm-link-input"
          type="url"
          inputMode="url"
          placeholder="Or paste a TrackMan report link"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              go();
            }
          }}
          disabled={lm.busy}
        />
        <button type="button" className="lm-link-btn" onClick={go} disabled={lm.busy || !url.trim()}>
          {lm.busy ? 'Reading…' : 'Import'}
        </button>
      </div>
      <LmImportResult lm={lm} />
    </div>
  );
}
