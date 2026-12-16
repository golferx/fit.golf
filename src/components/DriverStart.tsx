'use client';

export type DriverEntry = 'report' | 'link' | 'manual' | 'questions';

/** Start of the driver fit: where the numbers come from. */
export default function DriverStart({ onPick }: { onPick: (entry: DriverEntry) => void }) {
  return (
    <main className="fit-main">
      <h1 className="fit-title">Fit driver + shaft</h1>
      <div className="fit-toggle" role="group" aria-label="What to fit">
        <button type="button" className="fit-button" aria-pressed="true">Driver + shaft</button>
        <a className="fit-button" href="/shafts">Shaft only</a>
      </div>
      <p className="fit-text fit-muted">Measured numbers give the most precise fit. Use the averages from your driver session.</p>
      <div className="fit-choices">
        <button type="button" className="fit-choice" onClick={() => onPick('report')}>
          <b>Upload a launch-monitor report</b> <span className="fit-choice-aside">(PDF, screenshot or Foresight CSV)</span>
        </button>
        <button type="button" className="fit-choice" onClick={() => onPick('link')}>
          <b>Paste a TrackMan report link</b>
        </button>
        <button type="button" className="fit-choice" onClick={() => onPick('manual')}>
          <b>Enter numbers by hand</b>
        </button>
      </div>
      <p className="fit-meta">
        No launch monitor?{' '}
        <button type="button" className="fit-link" onClick={() => onPick('questions')}>Answer questions instead</button>. The
        result marks which numbers are estimates.
      </p>
    </main>
  );
}
