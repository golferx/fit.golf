import type { ReactNode } from 'react';

/** The answer box at the top of a result: one cell per pick, then the
 *  commission line when the box has a shop link. */
export function Answer({ children }: { children: ReactNode }) {
  return <div className="fit-answer">{children}</div>;
}

export function AnswerCell({ label, value, list, meta }: { label: string; value: ReactNode; list?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="fit-answer-cell">
      <span className="fit-label">{label}</span>
      <span className="fit-answer-value">{value}</span>
      {list && <span className="fit-answer-list">{list}</span>}
      {meta && <span className="fit-answer-meta">{meta}</span>}
    </div>
  );
}

/** Every shop link carries this line, in the same sentence. */
export function Disclosure({ children }: { children?: ReactNode }) {
  return (
    <div className="fit-disclosure">
      {children}
      {children ? ' · ' : ''}we earn a commission on purchases; it does not affect the order.
    </div>
  );
}
