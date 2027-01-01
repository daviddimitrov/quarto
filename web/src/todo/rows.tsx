import { useEffect, useRef, useState, type CSSProperties, type TouchEvent } from "react";

import { allMeta } from "./alle";
import { agoText, daysUntil } from "./dates";
import { ART_ICON, ART_NAME } from "./auszeit";
import { unterBlitz } from "./Kombo";
import { hasDetail, isWork, linkParts, menuItems, subProgress, todayMeta, type MenuAction, type MenuKind, type Meta } from "./logic";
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
  /** Tipp auf den Namen ohne Details: in Heute die Details, in Alle Bearbeiten. */
  onOpen: (id: string) => void;
  onMenu: (menu: MenuState) => void;
  onSwipeToday: (id: string) => void;
  /** Inaktive Serie wieder einschalten. */
  onAktiv: (id: string) => void;
}

interface Swipe {
  x: number;
  y: number;
  dx: number;
  horizontal: boolean | null;
}

function MetaSpan({ m }: { m: Meta }) {
  const chip = { chip: "chip", "chip-hot": "chip hot", "chip-late": "chip hot late" }[m.kind as string];
  const cls = chip ?? `mono ${m.kind}`;
  return <span className={cls}>{m.text}</span>;
}

/** Priorität: Anzahl voller Balken und Name je Stufe. */
const STUFEN: Record<string, [number, string]> = { asap: [4, "ASAP"], high: [3, "Hoch"], medium: [2, "Mittel"], low: [1, "Niedrig"] };

/** Priorität als Balken wie beim Handyempfang, vier volle Balken sind ASAP. */
function Prio({ stufe }: { stufe: string }) {
  const [voll, name] = STUFEN[stufe] ?? STUFEN.low;
  return (
    <svg className={`prio prio-${stufe}`} viewBox="0 0 18 16" role="img" aria-label={`Priorität ${name}`}>
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={i * 4.8} y={12 - i * 4} width="3.4" height={4 + i * 4} rx="1.2" opacity={i < voll ? 1 : 0.25} />
      ))}
    </svg>
  );
}

function RowMeta({ task, kind }: { task: Task; kind: RowKind }) {
  if (kind !== "all") {
    return (
      <div className="meta">
        {todayMeta(task, Date.now(), kind === "long").map((m) => (
          <MetaSpan key={m.text} m={m} />
        ))}
      </div>
    );
  }
  const { date, rhythm, duration, prio } = allMeta(task);
  const art = isWork(task) ? "vacation" : "travel";
  return (
    <div className="meta">
      {task.pausiert && !task.inaktiv && <i className={`bi ${ART_ICON[art]}`} role="img" aria-label={`Pausiert, ${ART_NAME[art]}`} />}
      {date && <MetaSpan m={date} />}
      {rhythm && <span className="mono muted rhythm">{rhythm}</span>}
      {duration && <span className="mono muted">{duration}</span>}
      {prio && <Prio stufe={prio} />}
    </div>
  );
}

export type RowKind = "today" | "long" | "all";

/**
 * Eine Aufgabe: Kästchen, Name, Infos rechts, „⋯“. Auf dem Handy öffnet Wischen nach links das Menü,
 * nach rechts holt es eine einmalige Aufgabe auf heute. Langes Drücken bleibt fürs Ziehen.
 * In Alle bleibt eine erledigte Zeile durchgestrichen stehen, bis die Aktion rausgeht (pendingDone).
 */
export function TaskRow({
  task,
  kind,
  open,
  pendingDone = false,
  h,
}: {
  task: Task;
  kind: RowKind;
  open: boolean;
  pendingDone?: boolean;
  h: RowHandlers;
}) {
  const id = String(task.id);
  const long = kind === "long";
  const subs = task.subtasks ?? [];
  const progress = subProgress(subs);
  const detail = hasDetail(task);
  const tmp = id.startsWith("tmp-");
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const [dx, setDx] = useState(0);

  const classes = [
    "row",
    long ? "long-row" : "",
    open && detail ? "open" : "",
    detail ? "has-detail" : "",
    pendingDone ? "pending-done" : "",
    dx > 50 ? "swipe-today" : "",
    task.inaktiv ? "inaktiv" : "",
    task.pausiert ? "pausiert" : "",
    kind === "today" && task.tageszeit ? `tz-${task.tageszeit}` : "",
  ];
  const menu = (anchor: DOMRect): MenuState => ({ id, kind: task.inaktiv ? "inaktiv" : kind, onToday: task.today === 1, serie: !!task.rhythm && !task.spontan, anchor });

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
    if (s.dx < -50 && rowRef.current) h.onMenu(menu(rowRef.current.getBoundingClientRect()));
    else if (long && s.dx > 50) h.onSwipeToday(id);
  };

  const onName = () => {
    if (detail) h.onToggle(id);
    else if (!tmp) h.onOpen(id);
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
      {kind === "today" ? (
        <button type="button" className={`check${task.spontan ? " spontan" : ""}`} aria-label="Erledigt" disabled={tmp} onClick={() => h.onCheck(task)}>
          <i className="bi bi-check" />
        </button>
      ) : task.inaktiv ? (
        <button type="button" className="plan-btn" aria-label="Einschalten" onClick={() => h.onAktiv(id)}>
          <i className="bi bi-play-fill" />
        </button>
      ) : (
        // Planen und Alle: kein Abhaken, der Kreis setzt auf Heute (gefüllt = steht auf Heute, Tipp nimmt es wieder runter)
        <button
          type="button"
          className={`plan-btn${task.today === 1 ? " on" : ""}`}
          aria-label={task.today === 1 ? "Nicht heute" : "Auf heute"}
          aria-pressed={task.today === 1}
          // Pausiertes blendet Heute aus, der Tipp hätte keine sichtbare Wirkung
          disabled={tmp || task.pausiert}
          onClick={() => h.onSwipeToday(id)}
        >
          <i className="bi bi-plus-lg" />
        </button>
      )}
      <div className="row-main">
        <button type="button" className="row-line" onClick={onName}>
          {/* In Alle zeigt der Umschalter den Kontext, dort keine Farbe */}
          <span className={`name ${kind !== "all" && isWork(task) ? "kx-arbeit" : ""}`}>{task.name}</span>
          {subs.length > 0 && !open && (
            <span
              className="sub-ring"
              role="img"
              aria-label={`${progress.done} von ${progress.total} Unterschritten erledigt`}
              style={{ "--p": progress.pct } as CSSProperties}
            />
          )}
          {task.notiz && !open && <i className="bi bi-journal-text muted" />}
        </button>
        {kind === "all" && task.zuletzt && (
          <button type="button" className="last" onClick={onName}>
            zuletzt {agoText(-daysUntil(task.zuletzt))}
          </button>
        )}
      </div>
      {open && subs.length > 0 && (
        <button type="button" className="edit-pen" aria-label="Bearbeiten" disabled={tmp} onClick={() => h.onOpen(id)}>
          <i className="bi bi-pencil" />
        </button>
      )}
      <RowMeta task={task} kind={kind} />
      <button
        ref={moreRef}
        type="button"
        className="more"
        aria-label="Mehr"
        disabled={tmp}
        onClick={() => moreRef.current && h.onMenu(menu(moreRef.current.getBoundingClientRect()))}
      >
        <i className="bi bi-three-dots" />
      </button>
      {open && detail && (
        <div className="detail">
          {subs.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`subtask${s.done ? " done" : ""}`}
              onClick={(e) => {
                if (!s.done) unterBlitz(e.currentTarget);
                h.onSubtask(id, String(s.id));
              }}
            >
              <span className="box">{s.done && <i className="bi bi-check" />}</span>
              <span className="sub-name">{s.name}</span>
            </button>
          ))}
          {task.notiz && <Note text={task.notiz} />}
        </div>
      )}
    </div>
  );
}

/** Antippen des Hakens öffnet die Aufgabe wieder, wo das geht. */
export function DoneRow({ item, onReopen }: { item: DoneItem; onReopen: (id: string) => void }) {
  return (
    <div className="row done-row">
      <span className="grip" aria-hidden="true" />
      {item.task ? (
        <button type="button" className="tick" aria-label={`${item.name} wieder öffnen`} onClick={() => onReopen(item.id)} />
      ) : (
        <span className="tick" aria-label="erledigt">
          <i className="bi bi-check-lg" />
        </span>
      )}
      <div className="row-main">
        <div className="row-line">
          <span className={`name ${isWork(item) ? "kx-arbeit" : ""}`}>{item.name}</span>
        </div>
      </div>
    </div>
  );
}

/** Evergreen in Alle: Antippen bearbeitet, Wischen nach links oder „⋯“ öffnet das Menü. */
export function EvergreenRow({ task, used, onOpen, onMenu }: { task: Task; used: boolean; onOpen: (id: string) => void; onMenu: (menu: MenuState) => void }) {
  const id = String(task.id);
  const tmp = id.startsWith("tmp-");
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const swipe = useRef<Swipe | null>(null);
  const [dx, setDx] = useState(0);
  const steps = task.subtasks?.length ?? 0;
  const menu = (anchor: DOMRect): MenuState => ({ id, kind: "evergreen", onToday: false, anchor });
  return (
    <div
      ref={rowRef}
      className="row ev-row"
      data-id={id}
      style={dx ? { transform: `translateX(${Math.max(-48, dx)}px)` } : undefined}
      onTouchStart={(e) => {
        const t = e.touches[0];
        swipe.current = { x: t.clientX, y: t.clientY, dx: 0, horizontal: null };
      }}
      onTouchMove={(e) => {
        const s = swipe.current;
        if (!s) return;
        const t = e.touches[0];
        const mx = t.clientX - s.x;
        if (s.horizontal === null && (Math.abs(mx) > 8 || Math.abs(t.clientY - s.y) > 8)) s.horizontal = Math.abs(mx) > Math.abs(t.clientY - s.y);
        if (!s.horizontal) return;
        s.dx = Math.min(0, mx);
        setDx(s.dx);
      }}
      onTouchEnd={() => {
        const s = swipe.current;
        swipe.current = null;
        setDx(0);
        if (s?.horizontal && !tmp && s.dx < -50 && rowRef.current) onMenu(menu(rowRef.current.getBoundingClientRect()));
      }}
    >
      <div className="row-main">
        <button type="button" className="row-line" disabled={tmp} onClick={() => onOpen(id)}>
          <span className="name">{task.name}</span>
        </button>
      </div>
      <div className="meta">
        {steps > 0 && <span className="mono muted">{steps} Schritte</span>}
        {used && <span className="chip">heute</span>}
      </div>
      <button
        ref={moreRef}
        type="button"
        className="more"
        aria-label="Mehr"
        disabled={tmp}
        onClick={() => moreRef.current && onMenu(menu(moreRef.current.getBoundingClientRect()))}
      >
        <i className="bi bi-three-dots" />
      </button>
    </div>
  );
}

export interface MenuState {
  id: string;
  kind: MenuKind;
  /** Steht die Aufgabe auf heute? Dann bietet Alle „Nicht heute“ an. */
  onToday: boolean;
  /** Hat einen Rhythmus, lässt sich also inaktiv schalten. */
  serie?: boolean;
  anchor: DOMRect;
}

/** „⋯“-Menü einer Zeile, schließt bei Klick daneben, Scrollen (Rad, Finger) und Esc. */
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
      if (ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    // Erst nach dem öffnenden Klick lauschen. Nur echtes Scrollen (Rad, Finger) schließt: WebKit meldet auch
    // „scroll“ ohne Bewegung (Neu-Layout), in der Mac-App ging das Menü so vor dem Klick auf „Auf heute“ zu.
    const t = setTimeout(() => {
      document.addEventListener("pointerdown", close);
      document.addEventListener("keydown", close);
      window.addEventListener("resize", close);
      window.addEventListener("wheel", close, { capture: true, passive: true });
      window.addEventListener("touchmove", close, { capture: true, passive: true });
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", close, true);
      window.removeEventListener("touchmove", close, true);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="row-menu" role="menu" style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden" }}>
      {menuItems(menu.kind, menu.onToday, menu.serie).map(([action, label, icon]) => (
        <button key={action} type="button" role="menuitem" className={action === "delete" ? "danger" : ""} onClick={() => onPick(action, menu.id)}>
          <i className={`bi ${icon}`} />
          {label}
        </button>
      ))}
    </div>
  );
}
