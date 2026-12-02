import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { LEGACY_TODO_URL } from "../area";
import { formatDay, startOfToday } from "./dates";
import { hasDetail, isWork, linkParts, openStepsQuestion, progressText, subProgress, todayMeta, vacationText } from "./logic";
import type { TodoStore } from "./store";
import type { DoneItem, Task } from "./types";
import "./todo.css";

/** Ansichten, die noch in der bisherigen App laufen, bis sie umgezogen sind. */
const LATER = [
  { hash: "#alle", label: "Alle", short: "Alle", icon: "bi-list-ul" },
  { hash: "#kino", label: "Kino & TV", short: "Kino", icon: "bi-film" },
  { hash: "#aufbruch", label: "Aufbruch", short: "Aufbruch", icon: "bi-alarm" },
];

const legacy = (hash: string) => `${LEGACY_TODO_URL}${hash}`;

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

function TaskRow({
  task,
  open,
  checking,
  onToggle,
  onCheck,
  onSubtask,
}: {
  task: Task;
  open: boolean;
  checking: boolean;
  onToggle: () => void;
  onCheck: () => void;
  onSubtask: (subId: string) => void;
}) {
  const subs = task.subtasks ?? [];
  const progress = subProgress(subs);
  const detail = hasDetail(task);
  const classes = ["row", open && detail ? "open" : "", detail ? "has-detail" : "", checking ? "checked" : ""];
  return (
    <div className={classes.filter(Boolean).join(" ")}>
      <button type="button" className={`check${task.spontan ? " spontan" : ""}`} aria-label="Erledigt" onClick={onCheck}>
        <i className="bi bi-check" />
      </button>
      <div className="row-main">
        <button type="button" className="row-line" onClick={detail ? onToggle : undefined}>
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
              <button key={s.id} type="button" className={`subtask${s.done ? " done" : ""}`} onClick={() => onSubtask(String(s.id))}>
                <span className="box">{s.done && <i className="bi bi-check" />}</span>
                <span className="sub-name">{s.name}</span>
              </button>
            ))}
            {task.notiz && <Note text={task.notiz} />}
          </div>
        )}
      </div>
      <div className="meta">
        {todayMeta(task).map((m) => (
          <span key={m.text} className={m.kind === "chip" || m.kind === "chip-hot" ? `chip${m.kind === "chip-hot" ? " hot" : ""}` : `mono ${m.kind}`}>
            {m.text}
          </span>
        ))}
      </div>
    </div>
  );
}

function DoneRow({ item }: { item: DoneItem }) {
  return (
    <div className="row done-row">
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

/** Rückgängig-Hinweis unten, mit ablaufendem Balken. */
function UndoToast({ store }: { store: TodoStore }) {
  const { pending } = useSyncExternalStore(store.subscribe, store.getState);
  if (!pending) return null;
  return (
    <div className="toast run" key={pending.seq} role="status">
      <span className="undo-text">{pending.label}</span>
      <button type="button" className="undo-btn" onClick={() => store.undo()}>
        Rückgängig <kbd className="key-hint">⌘Z</kbd>
      </button>
      <span className="toast-bar" />
    </div>
  );
}

/** Sync wie in der bisherigen App: beim Zurückkommen, beim Fokus und alle 60 Sekunden. */
function useSync(store: TodoStore) {
  useEffect(() => {
    void store.load();
    const onVisible = () => {
      if (document.hidden) store.flush();
      else void store.load();
    };
    const onFocus = () => void store.load();
    const onHide = () => store.flush();
    const timer = setInterval(() => {
      if (!document.hidden) void store.load();
    }, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", onHide);
    };
  }, [store]);

  // ⌘Z nimmt die letzte Aktion zurück, solange der Hinweis steht
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && store.getState().pending) {
        e.preventDefault();
        store.undo();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [store]);
}

export function Todo({ store, nav }: { store: TodoStore; nav?: ReactNode }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [checking, setChecking] = useState<string | null>(null);
  useSync(store);

  const toggle = useCallback((id: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const check = (task: Task) => {
    const question = openStepsQuestion(task);
    // Offene Unteraufgaben gingen beim Abhaken verloren, darum vorher nachfragen
    if (question && !window.confirm(question)) return;
    setChecking(String(task.id));
    setTimeout(() => {
      setChecking(null);
      store.run("done", [String(task.id)]);
    }, 220);
  };

  const tasks = store.openToday();
  const vacation = vacationText(state.profile);

  return (
    <div className="app todo">
      <aside className="sidebar">
        {nav}
        <div className="side-section">To-Do</div>
        <nav className="side-nav">
          <a className="side-link active" href="#/todo">
            <i className="bi bi-sun" />
            <span>Heute</span>
            <span className="count mono">{tasks.length || ""}</span>
          </a>
          {LATER.map((v) => (
            <a key={v.hash} className="side-link" href={legacy(v.hash)}>
              <i className={`bi ${v.icon}`} />
              <span>{v.label}</span>
              <i className="bi bi-box-arrow-up-right later" />
            </a>
          ))}
        </nav>
        <a className="side-link side-account" href={legacy("#konto")}>
          <i className="bi bi-person-circle" />
          <span>Konto</span>
          <i className="bi bi-box-arrow-up-right later" />
        </a>
      </aside>

      <main className="main">
        <div className="content todo-content">
          <header className="topbar">
            <div className="seg" role="tablist">
              <button type="button" className="active">
                Heute
              </button>
              {LATER.map((v) => (
                <a key={v.hash} href={legacy(v.hash)}>
                  {v.short}
                </a>
              ))}
            </div>
            <a className="icon-btn" href={legacy("#konto")} aria-label="Konto">
              <i className="bi bi-person-circle" />
            </a>
          </header>

          <div className="page-head">
            <h1>Heute</h1>
            <span className="mono muted">{formatDay(startOfToday())}</span>
            <span className="mono muted view-count">{progressText(tasks.length, state.done.length)}</span>
          </div>

          {vacation && (
            <div className="banner">
              <i className="bi bi-sun" />
              <span>{vacation}</span>
            </div>
          )}
          {state.error && (
            <button type="button" className="banner warn" onClick={() => store.dismissError()}>
              <i className="bi bi-exclamation-triangle" />
              <span>{state.error}</span>
            </button>
          )}

          <div className="list">
            {state.today === null && <div className="empty">Lädt …</div>}
            {state.today !== null && tasks.length === 0 && <div className="empty">Alles erledigt</div>}
            {tasks.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                open={open.has(String(t.id))}
                checking={checking === String(t.id)}
                onToggle={() => toggle(String(t.id))}
                onCheck={() => check(t)}
                onSubtask={(sub) => store.toggleSubtask(String(t.id), sub)}
              />
            ))}
          </div>
          {state.done.length > 0 && (
            <div className="list done-list">
              {state.done.map((d) => (
                <DoneRow key={d.id} item={d} />
              ))}
            </div>
          )}

          <a className="later-note" href={legacy("#heute")}>
            Einmalig, Evergreens und das Menü an den Aufgaben laufen noch in der bisherigen App
            <i className="bi bi-box-arrow-up-right" />
          </a>
        </div>
      </main>
      <UndoToast store={store} />
    </div>
  );
}
