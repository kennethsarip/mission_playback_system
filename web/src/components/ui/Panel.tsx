import { type ReactNode, useId } from 'react';

type Props = {
  title: string;
  /** Right-aligned detail in the header (units, counts, a status). */
  meta?: ReactNode;
  children: ReactNode;
  /** No padding around the body: for charts and tables that bring their own. */
  flush?: boolean;
  className?: string;
  /** Its content is being replaced (e.g. the next page of a table is loading). */
  busy?: boolean;
};

/** A bordered panel with an uppercase title: the unit every page is built from. */
export default function Panel({ title, meta, children, flush = false, className = '', busy }: Props) {
  const id = useId();
  return (
    <section className={`panel ${className}`} aria-labelledby={id} aria-busy={busy}>
      <div className="panel-head">
        <h2 id={id} className="label" style={{ margin: 0 }}>
          {title}
        </h2>
        {meta && (
          <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11 }}>
            {meta}
          </div>
        )}
      </div>
      <div style={{ padding: flush ? 0 : 14 }}>{children}</div>
    </section>
  );
}
