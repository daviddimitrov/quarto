import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { PRIORITIES, formFields, formProblem, formOf, formTitle, emptyForm, type TaskForm } from "./alle";
import { errorText } from "./api";
import { isWork } from "./logic";
import type { Kontext, Tageszeit, Task } from "./types";
import "./auszeit.css";

/** Nativer Dialog, ein Klick auf den Hintergrund schließt ihn. */
export function Dialog({ title, small, action, onClose, children }: { title: string; small?: boolean; /** Knopf rechts neben dem Titel. */ action?: ReactNode; onClose: () => void; children: ReactNode }) {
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
      <div className="dialog-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </dialog>
  );
}

/** Rahmen für Formulare im Dialog: speichert, zeigt Fehler im Dialog und sperrt so lange die Knöpfe. */
export function Formular({ title, frage, gesperrt = false, onSave, onDelete, onClose, children }: { title: string; /** Rückfrage vor dem Löschen. */ frage?: string; /** Speichern erst möglich, wenn die Eingaben passen. */ gesperrt?: boolean; onSave: () => Promise<unknown>; onDelete?: () => Promise<unknown>; onClose: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = (arbeit: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    arbeit().catch((e: unknown) => {
      setError(errorText(e, "Konnte nicht gespeichert werden. Bitte noch einmal versuchen."));
      setBusy(false);
    });
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          run(onSave);
        }}
      >
        {children}
        {error && (
          <p className="small" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          {onDelete && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => window.confirm(frage) && run(onDelete)}>
              Löschen
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary" disabled={busy || gesperrt}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const TAGESZEITEN: { value: Tageszeit | null; label: string; icon: string }[] = [
  { value: "morgens", label: "Morgens", icon: "bi-sunrise" },
  { value: null, label: "Irgendwann", icon: "bi-clock" },
  { value: "abends", label: "Abends", icon: "bi-moon-stars" },
];

/** Tageszeit: färbt und ordnet die Aufgabe in Heute. */
function TageszeitPicker({ value, onChange }: { value: Tageszeit | null; onChange: (v: Tageszeit | null) => void }) {
  return (
    <div className="field">
      <span>Tageszeit</span>
      <div className="tz-seg" role="radiogroup" aria-label="Tageszeit">
        {TAGESZEITEN.map((t) => (
          <button key={t.label} type="button" role="radio" aria-checked={value === t.value} className={`tz-${t.value ?? "jederzeit"}${value === t.value ? " on" : ""}`} onClick={() => onChange(t.value)}>
            <i className={`bi ${t.icon}`} />
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Ausgeschaltet kommt die Aufgabe auch auf Reisen. */
function ZuhauseSchalter({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch-row az-schalter">
      <b>Nur zu Hause</b>
      <span className="muted small">Pausiert, wenn du verreist bist</span>
      <input type="checkbox" role="switch" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Details: Unteraufgaben (eine pro Zeile) und Notiz, für Heute und Einmalig. */
export function DetailsDialog({ task, onSave, onClose }: { task: Task; onSave: (subtasks: string, notiz: string, tageszeit: Tageszeit | null, zuhause: boolean) => void; onClose: () => void }) {
  const [subtasks, setSubtasks] = useState((task.subtasks ?? []).map((s) => s.name).join("\n"));
  const [notiz, setNotiz] = useState(task.notiz ?? "");
  const [tageszeit, setTageszeit] = useState(task.tageszeit ?? null);
  const [zuhause, setZuhause] = useState(!!task.zuhause);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(subtasks, notiz, tageszeit, zuhause);
  };
  return (
    <Dialog title={task.name} onClose={onClose}>
      <form onSubmit={submit}>
        <TageszeitPicker value={tageszeit} onChange={setTageszeit} />
        {!isWork(task) && <ZuhauseSchalter value={zuhause} onChange={setZuhause} />}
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

const RHYTHM_INFO = (
  <>
    <b>7</b> = alle 7 Tage nach Erledigung
    <br />
    <b>do</b> = jeden Donnerstag (mo, di, mi, do, fr, sa, so)
    <br />
    <b>15.</b> = jeden Monat am 15.
    <br />
    <b>eom</b> = letzter Tag im Monat
    <br />
    <b>0</b> = einmalig
  </>
);

/** Ein Dialog für Neu und Bearbeiten in Alle. Schließt erst, wenn der Server das Speichern bestätigt. */
export function TaskDialog({
  task,
  kontext,
  error,
  onSave,
  onClose,
}: {
  task: Task | null;
  kontext: Kontext;
  /** Fehler vom Speichern. Das Banner der Seite liegt hinter dem Dialog. */
  error?: string | null;
  onSave: (form: TaskForm) => Promise<boolean>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<TaskForm>(() => (task ? formOf(task) : emptyForm()));
  const [info, setInfo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fields = formFields(!!task?.evergreen, kontext);
  const { privateOnly, schedule } = fields;
  const field = (key: Exclude<keyof TaskForm, "tageszeit" | "inaktiv" | "zuhause">) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });
  const submit = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const p = formProblem(form, fields);
    setProblem(p);
    if (p) return;
    setSaving(true);
    void onSave(form).then((ok) => {
      if (!ok) setSaving(false);
    });
  };
  // Nur Serien können ruhen. Gilt wie alles im Fenster erst mit „Speichern“
  const aktivKnopf = !!task?.rhythm && !task.spontan && !task.evergreen && (
    <button type="button" className={`aktiv-btn${form.inaktiv ? "" : " on"}`} role="switch" aria-checked={!form.inaktiv} aria-label="Aktiv" onClick={() => setForm((f) => ({ ...f, inaktiv: !f.inaktiv }))}>
      <i className={`bi ${form.inaktiv ? "bi-pause-circle" : "bi-check-circle-fill"}`} />
      {form.inaktiv ? "Inaktiv" : "Aktiv"}
    </button>
  );
  return (
    <Dialog title={formTitle(task, kontext)} action={aktivKnopf} onClose={onClose}>
      <form noValidate onSubmit={submit}>
        <label className="field">
          <span>Aufgabe</span>
          <input required type="text" placeholder="Hamster waschen" {...field("name")} />
        </label>
        {schedule && (
          <div className="grid2">
            <label className="field">
              <span>Fällig am</span>
              <input required type="date" {...field("dueDate")} />
            </label>
            <label className="field">
              <span>
                Rhythmus{" "}
                <button type="button" className="info-btn" aria-label="Hilfe" onClick={() => setInfo(!info)}>
                  <i className="bi bi-info-circle" />
                </button>
              </span>
              <input required type="text" placeholder="7, do, 15. oder eom" autoCapitalize="none" {...field("rhythm")} />
            </label>
            {info && (
              <button type="button" className="pop-inline span2" onClick={() => setInfo(false)}>
                {RHYTHM_INFO}
              </button>
            )}
            {privateOnly && (
              <>
                <label className="field">
                  <span>Priorität</span>
                  <select required {...field("priority")}>
                    {PRIORITIES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Dauer</span>
                  <div className="with-unit">
                    <input required type="number" min="0" inputMode="numeric" placeholder="15" {...field("duration")} />
                    <span className="mono muted">min</span>
                  </div>
                </label>
              </>
            )}
          </div>
        )}
        <TageszeitPicker value={form.tageszeit} onChange={(tageszeit) => setForm((f) => ({ ...f, tageszeit }))} />
        {privateOnly && <ZuhauseSchalter value={!!form.zuhause} onChange={(zuhause) => setForm((f) => ({ ...f, zuhause }))} />}
        <label className="field">
          <span>Unteraufgaben, eine pro Zeile</span>
          <textarea rows={3} {...field("subtasks")} />
        </label>
        <label className="field">
          <span>Notiz</span>
          <textarea rows={2} placeholder="Infos, Links" {...field("notiz")} />
        </label>
        {(problem ?? (saving ? null : error)) && (
          <p className="banner warn" role="alert">
            <i className="bi bi-exclamation-triangle" />
            <span>{problem ?? error}</span>
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          {/* Klick direkt behandeln: iOS-Safari schickt das Formular im Dialog teils gar nicht ab */}
          <button type="submit" className="btn primary" disabled={saving} onClick={submit}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}
