import type { ReactNode } from 'react';

export type Stat = { label: string; value: ReactNode; tone?: 'default' | 'accent' | 'warn' | 'danger' };

const TONE = {
  default: 'var(--gray-12)',
  accent: 'var(--teal-11)',
  warn: 'var(--amber-11)',
  danger: 'var(--red-11)',
};

/** A row of labelled values across the top of a page, like a telemetry header. */
export default function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <dl
      className="panel"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fit, minmax(150px, 1fr))`,
        margin: 0,
      }}
    >
      {stats.map((s, i) => (
        <div
          key={s.label}
          style={{ padding: '10px 14px', borderLeft: i ? '1px solid var(--line)' : undefined, minWidth: 0 }}
        >
          <dt className="label">{s.label}</dt>
          <dd
            className="mono"
            style={{
              margin: '4px 0 0',
              fontSize: 17,
              color: TONE[s.tone ?? 'default'],
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {s.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
