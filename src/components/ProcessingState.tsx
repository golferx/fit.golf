'use client';

interface Step {
  /** The step's name, e.g. "Window". */
  label: string;
  /** What the engine does in it, shown as the step runs. */
  detail: string;
}

/** The driver fit's steps, in the order the engine runs them. */
const DRIVER_STEPS: Step[] = [
  { label: 'Window', detail: 'the launch, spin and descent targets for your speed and attack angle' },
  { label: 'Loft', detail: 'the loft that fits your speed, attack angle and spin' },
  { label: 'Heads', detail: 'every driver scored on what your numbers call for' },
  { label: 'Shaft', detail: 'weight window and flex from speed and tempo; tip from spin and launch' },
  { label: 'Explanation', detail: 'Claude writes the plain-words summary from these numbers' },
];

/** The bag fit's steps. */
export const BAG_STEPS: Step[] = [
  { label: 'Profile', detail: 'your speed, carries and what you carry now' },
  { label: 'Top slot', detail: 'the club below the driver' },
  { label: 'Gaps', detail: 'carry gaps down to the irons' },
  { label: 'Fillers', detail: 'the clubs that fill the gaps, and the long-iron slot' },
  { label: 'Explanation', detail: 'Claude writes the plain-words summary from these numbers' },
];

interface Props {
  currentStep: number; // 1..steps.length
  steps?: Step[];
  title?: string;
}

/** The working list: each step of the fit, ticked off as the engine runs. */
export default function ProcessingState({ currentStep, steps = DRIVER_STEPS, title = 'Working' }: Props) {
  return (
    <main className="fit-main" aria-live="polite">
      <h1 className="fit-title">{title}</h1>
      <ol className="fit-steps">
        {steps.map((s, i) => {
          const n = i + 1;
          const state = n < currentStep ? 'done' : n === currentStep ? 'running' : 'waiting';
          return (
            <li key={s.label} className={state === 'waiting' ? 'fit-muted' : undefined}>
              <b>{s.label}.</b> <span className="fit-result">{state === 'done' ? `done · ${s.detail}` : state === 'running' ? `${s.detail} …` : s.detail}</span>
            </li>
          );
        })}
      </ol>
      <p className="fit-meta">The explanation step can take up to 30 seconds.</p>
    </main>
  );
}
