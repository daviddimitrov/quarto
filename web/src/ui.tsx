/** Kleine gemeinsame Bausteine für alle Bereiche. */
import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Seitenkopf: am Mac über dem Inhalt, auf dem iPhone in der festen Kopfzeile (Plätze dafür in Shell.tsx). */
export function PageHead({ title, meta, nav }: { title: string; meta?: ReactNode; nav?: ReactNode }) {
  const [bar, setBar] = useState<{ title: HTMLElement; extra: HTMLElement } | null>(null);
  useLayoutEffect(() => {
    const titleSlot = document.getElementById("kopf-titel");
    const extraSlot = document.getElementById("kopf-rechts");
    if (titleSlot && extraSlot) setBar({ title: titleSlot, extra: extraSlot });
  }, []);
  const extra = (
    <>
      {meta && <span className="mono muted">{meta}</span>}
      {nav && <div className="nav">{nav}</div>}
    </>
  );
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {extra}
      {bar && createPortal(<h1>{title}</h1>, bar.title)}
      {bar && createPortal(extra, bar.extra)}
    </div>
  );
}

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
