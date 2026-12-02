import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import type { Task } from "./types";

/** Nativer Dialog, ein Klick auf den Hintergrund schließt ihn. */
function Dialog({ title, small, onClose, children }: { title: string; small?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog${small ? " dialog-small" : ""}`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}

/** Details: Unteraufgaben (eine pro Zeile) und Notiz, für Heute und Einmalig. */
export function DetailsDialog({ task, onSave, onClose }: { task: Task; onSave: (subtasks: string, notiz: string) => void; onClose: () => void }) {
  const [subtasks, setSubtasks] = useState((task.subtasks ?? []).map((s) => s.name).join("\n"));
  const [notiz, setNotiz] = useState(task.notiz ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(subtasks, notiz);
  };
  return (
    <Dialog title={task.name} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Unteraufgaben, eine pro Zeile</span>
          <textarea rows={5} value={subtasks} onChange={(e) => setSubtasks(e.target.value)} />
        </label>
        <label className="field">
          <span>Notiz</span>
          <textarea rows={4} value={notiz} onChange={(e) => setNotiz(e.target.value)} />
        </label>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Deadline einer Einmalig-Aufgabe per Kalender setzen oder entfernen. */
export function DeadlineDialog({ task, onSave, onClose }: { task: Task; onSave: (value: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(task.deadline ?? "");
  return (
    <Dialog title={task.name} small onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(value);
        }}
      >
        <label className="field">
          <span>Deadline</span>
          <input type="date" value={value} onChange={(e) => setValue(e.target.value)} required />
        </label>
        <div className="actions">
          {task.deadline && (
            <button type="button" className="btn danger" onClick={() => onSave("")}>
              Entfernen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function DeleteDialog({ task, onDelete, onClose }: { task: Task; onDelete: () => void; onClose: () => void }) {
  return (
    <Dialog title="Löschen?" small onClose={onClose}>
      <p>„{task.name}“ wird endgültig gelöscht.</p>
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>
          Abbrechen
        </button>
        <button type="button" className="btn danger" onClick={onDelete}>
          Löschen
        </button>
      </div>
    </Dialog>
  );
}
