import type { ReactNode } from 'react';

export interface DetailCardProps {
  title: string;
  /** Muted, beside the h3 and outside it. */
  subtitle?: string;
  /** Shown instead of the children; undefined: show the children. */
  empty: string | undefined;
  children?: ReactNode;
}

/** One titled box of the detail panel. */
export function DetailCard({ title, subtitle, empty, children }: DetailCardProps) {
  return (
    <div className="box">
      <div className="box-head">
        <h3>{title}</h3>
        {subtitle !== undefined && <span className="muted">{subtitle}</span>}
      </div>
      {empty === undefined ? children : <div className="muted">{empty}</div>}
    </div>
  );
}
