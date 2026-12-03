import { useEffect, useRef, useState, type TouchEvent } from "react";

import { hasDetail, isWork, linkParts, menuItems, subProgress, todayMeta, type MenuAction } from "./logic";
import type { DoneItem, Task } from "./types";

function Note({ text }: { text: string }) {
  return (
    <div className="note">
      {linkParts(text).map((p, i) =>
        p.href ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">
            {p.text}
          </a>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </div>
  );
}

export interface RowHandlers {
  onToggle: (id: string) => void;
  onCheck: (task: Task) => void;
  onSubtask: (id: string, subId: string) => void;
  onDetails: (id: string) => void;
  onMenu: (id: string, long: boolean, anchor: DOMRect) => void;
  onSwipeToday: (id: string) => void;
}

interface Swipe {
  x: number;
  y: number;
  dx: number;
  horizontal: boolean | null;
}

/**
 * Eine Aufgabe: Kästchen, Name, Infos rechts, „⋯“. Auf dem Handy öffnet Wischen nach links das Menü,
 * nach rechts holt es eine einmalige Aufgabe auf heute. Langes Drücken bleibt fürs Ziehen.
 */
export function TaskRow({ task, long, open, checking, h }: { task: Task; long: boolean; open: boolean; checking: boolean; h: RowHandlers }) {
  const id = String(task.id);
  const subs = task.subtasks ?? [];
  const progress = subProgress(subs);
  const detail = hasDetail(task);
  const tmp = id.startsWith("tmp-");
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const [dx, setDx] = useState(0);

  const classes = ["row", long ? "long-row" : "", open && detail ? "open" : "", detail ? "has-detail" : "", checking ? "checked" : "", dx > 50 ? "swipe-today" : ""];

  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    swipe.current = { x: t.clientX, y: t.clientY, dx: 0, horizontal: null };
  };
  const onTouchMove = (e: TouchEvent) => {
    const s = swipe.current;
    if (!s) return;
    const t = e.touches[0];
    const mx = t.clientX - s.x;
    const my = t.clientY - s.y;
    if (s.horizontal === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) s.horizontal = Math.abs(mx) > Math.abs(my);
    if (!s.horizontal) return;
    s.dx = long ? mx : Math.min(0, mx);
    setDx(s.dx);
  };
  const onTouchEnd = () => {
    const s = swipe.current;
    swipe.current = null;
    setDx(0);
    if (!s?.horizontal || tmp) return;
    if (s.dx < -50 && rowRef.current) h.onMenu(id, long, rowRef.current.getBoundingClientRect());
    else if (long && s.dx > 50) h.onSwipeToday(id);
  };

  const onName = () => {
    if (detail) h.onToggle(id);
    else if (!tmp) h.onDetails(id);
  };

  return (
    <div
      ref={rowRef}
      className={classes.filter(Boolean).join(" ")}
      data-id={id}
      data-long={task.longTerm ? "true" : "false"}
      style={dx ? { transform: `translateX(${Math.max(-48, Math.min(64, dx))}px)` } : undefined}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <span className="grip">
        <i className="bi bi-grip-vertical" />
      </span>
      <button type="button" className={`check${task.spontan ? " spontan" : ""}`} aria-label="Erledigt" disabled={tmp} onClick={() => h.onCheck(task)}>
        <i className="bi bi-check" />
      </button>
      <div className="row-main">
        <button type="button" className="row-line" onClick={onName}>
          <span className={`name ${isWork(task) ? "kx-arbeit" : ""}`}>{task.name}</span>
          {subs.length > 0 && (
            <span className="mono muted sub-count">
              {progress.done}/{progress.total}
            </span>
          )}
          {task.notiz && <i className="bi bi-journal-text muted" />}
        </button>
        {open && detail && (
          <div className="detail">
            {subs.length > 0 && (
              <div className="sub-progress">
                <span style={{ width: `${progress.pct}%` }} />
              </div>
            )}
            {subs.map((s) => (
              <button key={s.id} type="button" className={`subtask${s.done ? " done" : ""}`} onClick={() => h.onSubtask(id, String(s.id))}>
                <span className="box">{s.done && <i className="bi bi-check" />}</span>
                <span className="sub-name">{s.name}</span>
              </button>
            ))}
            {task.notiz && <Note text={task.notiz} />}
          </div>
        )}
      </div>
      <div className="meta">
        {todayMeta(task, Date.now(), long).map((m) => (
          <span key={m.text} className={m.kind === "chip" || m.kind === "chip-hot" ? `chip${m.kind === "chip-hot" ? " hot" : ""}` : `mono ${m.kind}`}>
            {m.text}
          </span>
        ))}
      </div>
      <button
        ref={moreRef}
        type="button"
        className="more"
        aria-label="Mehr"
        disabled={tmp}
        onClick={() => moreRef.current && h.onMenu(id, long, moreRef.current.getBoundingClientRect())}
      >
        <i className="bi bi-three-dots" />
      </button>
    </div>
  );
}

export function DoneRow({ item }: { item: DoneItem }) {
  return (
    <div className="row done-row">
      <span className="grip" aria-hidden="true" />
      <span className="tick" aria-label="erledigt">
        <i className="bi bi-check-lg" />
      </span>
      <div className="row-main">
        <div className="row-line">
          <span className={`name ${isWork(item) ? "kx-arbeit" : ""}`}>{item.name}</span>
        </div>
      </div>
    </div>
  );
}

export interface MenuState {
  id: string;
  long: boolean;
  anchor: DOMRect;
}

/** „⋯“-Menü einer Zeile, schließt bei Klick daneben, Scrollen und Esc. */
export function RowMenu({ menu, onPick, onClose }: { menu: MenuState; onPick: (action: MenuAction, id: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = menu.anchor;
    const mw = el.offsetWidth;
    const mh = el.offsetHeight;
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = r.top - mh - 4;
    setPos({ top, left: Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8)) });
  }, [menu]);

  useEffect(() => {
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    // Erst nach dem öffnenden Klick lauschen
    const t = setTimeout(() => {
      document.addEventListener("pointerdown", close);
      document.addEventListener("keydown", close);
      window.addEventListener("resize", close);
      window.addEventListener("scroll", close, true);
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="row-menu" role="menu" style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden" }}>
      {menuItems(menu.long).map(([action, label, icon]) => (
        <button key={action} type="button" role="menuitem" className={action === "delete" ? "danger" : ""} onClick={() => onPick(action, menu.id)}>
          <i className={`bi ${icon}`} />
          {label}
        </button>
      ))}
    </div>
  );
}
