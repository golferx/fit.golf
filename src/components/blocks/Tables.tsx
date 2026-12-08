import type { ReactNode } from 'react';

export interface RankColumn {
  key: string;
  label: string;
  /** Mono, tabular figures (places, weights, points). */
  num?: boolean;
  /** Muted small text (stock / no longer made notes). */
  note?: boolean;
  right?: boolean;
}
export type RankRow = Record<string, ReactNode> & { _key: string; _you?: boolean };

/** A ranking with points. Places come from the engine (competition ranks:
 *  1, 2, 3=, 3=); this only lays them out. */
export function RankTable({ columns, rows, label }: { columns: RankColumn[]; rows: RankRow[]; label?: string }) {
  return (
    <div className="fit-scroll">
      <table className="fit-rank" aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.right ? 'fit-right' : undefined}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r._key} className={r._you ? 'is-you' : undefined}>
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={[c.num ? 'fit-num' : '', c.note ? 'fit-col-note' : '', c.right ? 'fit-right' : ''].filter(Boolean).join(' ') || undefined}
                >
                  {r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A small mono table of rules or windows. With `head`, a rule table; without,
 *  a key/value list whose first column is muted. */
export function SpecTable({ head, rows, label }: { head?: string[]; rows: ReactNode[][]; label?: string }) {
  return (
    <div className="fit-scroll">
      <table className="fit-spec" aria-label={label}>
        {head && (
          <thead>
            <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={!head && j === 0 ? 'fit-key' : undefined}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
