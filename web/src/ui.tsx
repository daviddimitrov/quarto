/** Kleine gemeinsame Bausteine für alle Bereiche. */
import type { ReactNode } from "react";

const WIDTHS = [62, 44, 78, 52, 36, 68];

/** Graue Platzhalter-Zeilen in Form einer Liste, solange noch nichts geladen ist. */
export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Lädt">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel-row">
          <span className="skel-box" />
          <span className="skel-bar" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
          <span className="skel-bar end" />
        </div>
      ))}
    </div>
  );
}

/** Leerer Zustand mit Symbol, Satz und optional Links, die weiterhelfen. */
export function EmptyState({
  icon,
  title,
  text,
  tone = "quiet",
  children,
}: {
  icon: string;
  title: string;
  text?: string;
  tone?: "quiet" | "celebrate";
  children?: ReactNode;
}) {
  return (
    <div className={`empty-state ${tone}`}>
      <i className={`bi ${icon}`} />
      <div className="empty-title">{title}</div>
      {text && <div className="empty-text">{text}</div>}
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}
