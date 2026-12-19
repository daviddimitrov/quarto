import { useEffect, useState, type FormEvent } from "react";

import { errorText, type TodoApi } from "./api";
import { Dialog } from "./dialogs";
import { viewHash } from "./alle";
import { archived, backlog, changelog, claudeText, labels, projects, upsert, type Ticket } from "./tickets";
import type { TodoStore } from "./store";
import { EmptyState, Skeleton } from "../ui";
import "./tickets.css";

const CACHE = "tickets";
const V = localStorage.getItem("tkV") ?? "A";
const PROJECT = "quarto.ticketProjekt";

/** Tickets je Projekt: Backlog mit Schließen-Knopf, oder (log) der Changelog der geschlossenen. Nie gelöscht, nur archiviert. */
export function Tickets({ api, store, log }: { api: TodoApi; store: TodoStore; log: boolean }) {
  const [all, setAll] = useState<Ticket[] | null>(() => store.cached<Ticket[]>(CACHE));
  const [projekt, setProjekt] = useState(() => localStorage.getItem(PROJECT) ?? "Quarto");
  const [extra, setExtra] = useState<string[]>([]);
  const [titel, setTitel] = useState("");
  const [edit, setEdit] = useState<Ticket | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const [message, setMessage] = useState("");

  const keep = (next: Ticket[]) => {
    setAll(next);
    store.remember(CACHE, next);
  };
  const load = () => {
    api
      .tickets()
      .then((r) => keep(r.tickets))
      .catch((e) => setMessage(errorText(e, "Tickets konnten nicht geladen werden.")));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [api]);

  const pick = (p: string) => {
    setProjekt(p);
    localStorage.setItem(PROJECT, p);
  };
  const save = (t: Ticket, fields: Partial<Ticket>) => {
    setMessage("");
    keep(upsert(all ?? [], { ...t, ...fields }));
    api
      .saveTicket(t.id, fields)
      .then((saved) => keep(upsert(store.cached<Ticket[]>(CACHE) ?? [], saved)))
      .catch((e) => {
        setMessage(errorText(e, "Konnte nicht gespeichert werden."));
        load();
      });
  };
  const add = (e: FormEvent) => {
    e.preventDefault();
    const n = titel.trim();
    if (!n) return;
    setTitel("");
    setMessage("");
    api
      .saveTicket(null, { titel: n, projekt })
      .then((t) => keep(upsert(all ?? [], t)))
      .catch((err) => setMessage(errorText(err, "Ticket konnte nicht angelegt werden.")));
  };
  const remove = (t: Ticket) => {
    if (!window.confirm(`„${t.titel}“ endgültig löschen?`)) return;
    setMessage("");
    keep((all ?? []).filter((x) => x.id !== t.id));
    api.deleteTicket(t.id).catch((e) => {
      setMessage(errorText(e, "Konnte nicht gelöscht werden."));
      load();
    });
  };
  const newProject = () => {
    const n = window.prompt("Neues Projekt")?.trim();
    if (!n) return;
    setExtra([...extra, n]);
    pick(n);
  };

  const list = all ?? [];
  const open = backlog(list, projekt);
  const days = changelog(list, projekt);
  const archiv = archived(list, projekt);

  return (
    <section className="tickets">
      <div className="tk-projects" role="tablist" aria-label="Projekt">
        {projects(list, extra).map((p) => (
          <button key={p} type="button" role="tab" aria-selected={p === projekt} className={p === projekt ? "on" : ""} onClick={() => pick(p)}>
            {p}
          </button>
        ))}
        <button type="button" aria-label="Neues Projekt" onClick={newProject}>
          <i className="bi bi-plus-lg" />
        </button>
      </div>
      {message && <p className="error">{message}</p>}
      {all === null && <Skeleton rows={4} />}
      {V === "A" && all !== null && !log && (
        <a className="tk-log-link tk-log-link-a" href={viewHash("changelog")}>
          <i className="bi bi-journal-check" /> Changelog
        </a>
      )}

      {all !== null && !log && (
        <>
          <form className="quick" onSubmit={add}>
            <i className="bi bi-plus-lg" />
            <input aria-label="Neues Ticket" placeholder={`Neues Ticket für ${projekt}`} autoComplete="off" enterKeyHint="done" value={titel} onChange={(e) => setTitel(e.target.value)} />
          </form>
          {V === "B" && (
            <a className="tk-log-card" href={viewHash("changelog")}>
              <i className="bi bi-journal-check" />
              <span>Changelog</span>
              <span className="muted">{days.reduce((n, d) => n + d.tickets.length, 0)} erledigt</span>
              <i className="bi bi-chevron-right" />
            </a>
          )}
          {open.length === 0 && <EmptyState icon="bi-check2-circle" title="Backlog leer" text="Neue Tickets oben eintippen." />}
          {open.map((t) => (
            <div key={t.id} className="tk-row">
              <button type="button" className="check" aria-label={`${t.titel} schließen`} onClick={() => save(t, { offen: false })} />
              <button type="button" className="tk-main" onClick={() => setEdit(t)}>
                <span className="tk-title">{t.titel}</span>
                <TicketMeta t={t} />
              </button>
              <CopyButton t={t} />
              <button type="button" className="more" aria-label={`${t.titel} bearbeiten`} onClick={() => setEdit(t)}>
                <i className="bi bi-three-dots" />
              </button>
            </div>
          ))}
          <div className="tk-bottom-links">
            {V === "C" && (
              <a className="link-btn" href={viewHash("changelog")}>
                <i className="bi bi-journal-check" /> Changelog
              </a>
            )}
            {archiv.length > 0 && (
              <button type="button" className="link-btn" onClick={() => setShowArchive(!showArchive)}>
                <i className="bi bi-archive" /> Archiv ({archiv.length})
              </button>
            )}
          </div>
          {showArchive &&
            archiv.map((t) => (
              <div key={t.id} className="tk-row archived">
                <span className="tk-main">
                  <span className="tk-title">{t.titel}</span>
                  <TicketMeta t={t} />
                </span>
                <button type="button" className="link-btn" onClick={() => save(t, { archiviert: false })}>
                  Wiederherstellen
                </button>
                <button type="button" className="more" aria-label={`${t.titel} endgültig löschen`} onClick={() => remove(t)}>
                  <i className="bi bi-trash" />
                </button>
              </div>
            ))}
        </>
      )}

      {all !== null && log && (
        <>
          <a className="link-btn tk-back" href={viewHash("tickets")}>
            <i className="bi bi-chevron-left" /> Backlog
          </a>
          {days.length === 0 && <EmptyState icon="bi-journal-check" title="Noch nichts geschlossen" text={`Geschlossene Tickets von ${projekt} erscheinen hier.`} />}
          {days.map((d) => (
            <div key={d.day}>
              <div className="section-head static">
                <span>{d.day}</span>
                <span className="rule" />
              </div>
              {d.tickets.map((t) => (
                <LogRow key={t.id} t={t} onReopen={() => save(t, { offen: true })} onDelete={() => remove(t)} />
              ))}
            </div>
          ))}
        </>
      )}

      {edit && (
        <TicketDialog
          t={edit}
          labelOptions={labels(list)}
          onClose={() => setEdit(null)}
          onSave={(fields) => {
            setEdit(null);
            save(edit, fields);
          }}
        />
      )}
    </section>
  );
}

function TicketMeta({ t }: { t: Ticket }) {
  return (
    <span className="tk-meta">
      {t.labels.map((l) => (
        <span key={l} className="tk-chip">
          {l}
        </span>
      ))}
    </span>
  );
}

function CopyButton({ t, big }: { t: Ticket; big?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    navigator.clipboard
      .writeText(claudeText(t))
      .then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      })
      .catch(() => undefined);
  };
  return (
    <button type="button" className={big ? "btn primary tk-copy-big" : "tk-copy"} aria-label="Für Claude kopieren" onClick={copy}>
      <i className={`bi ${done ? "bi-clipboard-check" : "bi-clipboard"}`} />
      {big ? (done ? "Kopiert" : "Für Claude kopieren") : done ? "Kopiert" : "Claude"}
    </button>
  );
}

function LogRow({ t, onReopen, onDelete }: { t: Ticket; onReopen: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`tk-log${t.archiviert ? " archived" : ""}`}>
      <button type="button" className="tk-log-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i className="bi bi-check-circle-fill" />
        <span className="tk-title">{t.titel}</span>
        {t.archiviert && <i className="bi bi-archive muted" aria-label="Archiviert" />}
        <TicketMeta t={t} />
      </button>
      {open && (
        <div className="tk-log-body">
          {t.beschreibung && <p>{t.beschreibung}</p>}
          <div className="tk-log-actions">
            <button type="button" className="link-btn" onClick={onReopen}>
              Wieder öffnen
            </button>
            <button type="button" className="link-btn tk-delete" onClick={onDelete}>
              <i className="bi bi-trash" /> Löschen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function TicketDialog({ t, labelOptions, onSave, onClose }: { t: Ticket; labelOptions: string[]; onSave: (fields: Partial<Ticket>) => void; onClose: () => void }) {
  const [form, setForm] = useState({ titel: t.titel, beschreibung: t.beschreibung, labels: t.labels });
  const [options, setOptions] = useState(labelOptions);
  const toggle = (l: string) => setForm({ ...form, labels: form.labels.includes(l) ? form.labels.filter((x) => x !== l) : [...form.labels, l] });
  const newLabel = () => {
    const n = window.prompt("Neues Label")?.trim();
    if (!n) return;
    if (!options.includes(n)) setOptions([...options, n]);
    if (!form.labels.includes(n)) setForm({ ...form, labels: [...form.labels, n] });
  };
  return (
    <Dialog title={t.projekt} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (form.titel.trim()) onSave({ ...form, titel: form.titel.trim() });
        }}
      >
        <label className="field">
          <span>Titel</span>
          <input value={form.titel} required maxLength={200} onChange={(e) => setForm({ ...form, titel: e.target.value })} />
        </label>
        <label className="field">
          <span>Beschreibung</span>
          <textarea rows={6} value={form.beschreibung} onChange={(e) => setForm({ ...form, beschreibung: e.target.value })} />
        </label>
        <div className="field">
          <span>Labels</span>
          <div className="tk-labels">
            {options.map((l) => (
              <button key={l} type="button" aria-pressed={form.labels.includes(l)} className={form.labels.includes(l) ? "on" : ""} onClick={() => toggle(l)}>
                {l}
              </button>
            ))}
            <button type="button" onClick={newLabel}>
              <i className="bi bi-plus" /> Label
            </button>
          </div>
        </div>
        <CopyButton t={{ ...t, ...form }} big />
        <div className="actions">
          <button type="button" className="btn" onClick={() => onSave({ archiviert: true })}>
            <i className="bi bi-archive" /> Archivieren
          </button>
          <span className="spacer" />
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}
