import { useEffect, useState } from "react";

import { errorText, type TodoApi } from "./api";
import { aktuell, diesenMonat, filmEvent, filmText, monatKurz, monatName, parseEvent, restText, resttage, wann } from "./datenights";
import { Dialog } from "./dialogs";
import type { TodoStore } from "./store";
import type { DateData, DateEvent, DateFilm, DatePunkt } from "./types";
import { feiern } from "../erfolg";
import "./datenights.css";

const CACHE = "dates";
const PERSONEN: { name: string; punkte: DatePunkt[] }[] = [
  { name: "David", punkte: ["david_1", "david_2"] },
  { name: "Judith", punkte: ["judith_1", "judith_2"] },
];

/** Date Nights: fünf Dates im Monat planen, darunter Events und Gutscheine. Gilt für den ganzen Haushalt. */
export function DateNights({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [data, setData] = useState<DateData | null>(() => store.cached<DateData>(CACHE));
  const [text, setText] = useState("");
  const [edit, setEdit] = useState<DateEvent | null>(null);
  const [oldOpen, setOldOpen] = useState(false);
  const [message, setMessage] = useState("");

  const keep = (next: DateData) => {
    setData(next);
    store.remember(CACHE, next);
  };
  const load = () => {
    api
      .dates()
      .then(keep)
      .catch(() => setMessage((m) => m || "Date Nights nicht erreichbar."));
  };

  useEffect(() => {
    load();
    // Der andere hakt mit ab und der Monat wechselt: beim Zurückkommen neu laden
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!data) return <div className="empty">{message || "Wird geladen …"}</div>;

  const fail = (fallback: string) => (e: unknown) => {
    setMessage(errorText(e, fallback));
    load();
  };

  const toggle = (punkt: DatePunkt) => {
    const erledigt = !data.punkte[punkt];
    if (!erledigt && !window.confirm("Date wieder offen?")) return;
    setMessage("");
    const punkte = { ...data.punkte, [punkt]: erledigt };
    keep({ ...data, punkte });
    if (Object.values(punkte).every(Boolean)) feiern("kometen", monatName(data.heute), "Alle Dates geschafft");
    api.setDate(punkt, data.heute.slice(0, 7), erledigt).then(keep).catch(fail("Nicht gespeichert"));
  };

  const save = (id: string | null, fields: Omit<DateEvent, "id">) => {
    setEdit(null);
    setMessage("");
    api.saveDateEvent(id, fields).then(load).catch(fail("Nicht gespeichert"));
  };

  const werte = Object.values(data.punkte);
  const done = werte.filter(Boolean).length;
  const offen = werte.length - done;
  const rest = resttage(data.heute);
  const offene = data.events.filter((e) => aktuell(e, data.heute));
  // Filme bis zum Starttag zwischen den Events, erschienene darunter, neueste zuerst
  const filme = data.filme ?? [];
  const kommende = filme.filter((f) => aktuell(filmEvent(f), data.heute));
  const erschienene = filme.filter((f) => !aktuell(filmEvent(f), data.heute)).reverse();
  const alt = data.events.filter((e) => !aktuell(e, data.heute));

  const punkt = (key: DatePunkt, label: string, note?: string) => (
    <button type="button" className={`date-punkt${data.punkte[key] ? " done" : ""}`} aria-pressed={data.punkte[key]} onClick={() => toggle(key)}>
      <span className="check">
        <i className="bi bi-check" />
      </span>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
    </button>
  );

  const tag = (datum: string) => (
    <span className="date-day" aria-hidden="true">
      <b>{Number(datum.slice(8))}</b>
      {monatKurz(datum)}
    </span>
  );

  const filmRow = (f: DateFilm) => {
    const e = filmEvent(f);
    const kommt = aktuell(e, data.heute);
    return (
      <a key={f.id} href="#/freizeit/kino" className={`gift-row date-ticket${diesenMonat(e, data.heute) ? " now" : ""}`} onClick={() => store.remember("mediaTab", !f.wer.length)}>
        {kommt ? tag(e.datum) : <i className="bi bi-film" />}
        <span className="gift-main">
          <span className="gift-title">{f.title}</span>
          <span className="gift-sub">{filmText(f)}</span>
        </span>
        {kommt && <span className="date-left">{restText(e, data.heute)}</span>}
      </a>
    );
  };

  const row = (e: DateEvent) => {
    const rest = restText(e, data.heute);
    return (
      <button key={e.id} type="button" className={`gift-row date-ticket${diesenMonat(e, data.heute) ? " now" : ""}`} onClick={() => setEdit(e)}>
        {e.art === "event" ? (
          tag(e.datum)
        ) : (
          <i className="bi bi-ticket-perforated" />
        )}
        <span className="gift-main">
          <span className="gift-title">{e.name}</span>
          <span className="gift-sub">{wann(e)}</span>
        </span>
        {rest && <span className="date-left">{rest}</span>}
      </button>
    );
  };

  return (
    <section className="dates">
      {message && <p className="small muted gift-msg">{message}</p>}
      <div className="panel date-hero">
        <div className="date-ring" style={{ ["--anteil" as string]: `${(done / werte.length) * 100}%` }}>
          <b>
            {done}/{werte.length}
          </b>
        </div>
        <div>
          <h2>{monatName(data.heute)}</h2>
          <p className="muted">{offen === 0 ? "Alles geplant" : `Noch ${rest === 1 ? "1 Tag" : `${rest} Tage`}, ${offen === 1 ? "1 Date" : `${offen} Dates`} offen`}</p>
        </div>
      </div>
      <div className="panel date-paar">
        {punkt("paar", "Paar-Date", data.punkte.paar ? undefined : `${data.dran} ist mit der Idee dran`)}
        <i className="bi bi-hearts" />
      </div>
      <div className="date-solo">
        {PERSONEN.map((p) => (
          <div key={p.name} className="panel" role="group" aria-label={p.name}>
            <b>{p.name}</b>
            {p.punkte.map((key, i) => (
              <div key={key}>{punkt(key, `Solo ${i + 1}`)}</div>
            ))}
          </div>
        ))}
      </div>

      <form
        className="quick dashed date-neu"
        onSubmit={(e) => {
          e.preventDefault();
          const neu = parseEvent(text.trim());
          if (!neu.name) return;
          setText("");
          save(null, { ...neu, notiz: "", eingeloest: false });
        }}
      >
        <i className="bi bi-plus-lg" />
        <input aria-label="Event oder Gutschein hinzufügen" placeholder="Lesung am 25.2., Massage bis 15.3." autoComplete="off" enterKeyHint="done" value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      {(["event", "gutschein"] as const).map((art) => {
        const eintraege = offene.filter((e) => e.art === art).map((e) => ({ datum: e.datum, zeile: row(e) }));
        const liste =
          art === "event"
            ? [
                ...[...eintraege, ...kommende.map((f) => ({ datum: f.releaseDate ?? "", zeile: filmRow(f) }))].sort((a, b) => a.datum.localeCompare(b.datum)),
                ...erschienene.map((f) => ({ datum: "", zeile: filmRow(f) })),
              ]
            : eintraege;
        return (
          liste.length > 0 && (
            <div key={art} className="date-gruppe">
              <div className="section-head static date-head">
                <span>{art === "event" ? "Events" : "Gutscheine"}</span>
                <span className="mono muted">{liste.length}</span>
                <span className="rule" />
              </div>
              {liste.map((l) => l.zeile)}
            </div>
          )
        );
      })}
      {alt.length > 0 && (
        <>
          <button type="button" className="section-head date-head" aria-expanded={oldOpen} onClick={() => setOldOpen(!oldOpen)}>
            <i className={`bi bi-chevron-${oldOpen ? "down" : "right"}`} />
            <span>Vorbei und eingelöst</span>
            <span className="mono muted">{alt.length}</span>
            <span className="rule" />
          </button>
          {oldOpen && <div className="date-old">{alt.map(row)}</div>}
        </>
      )}

      {edit && (
        <EventDialog
          event={edit}
          onClose={() => setEdit(null)}
          onSave={(fields) => save(edit.id, fields)}
          onDelete={() => {
            if (!window.confirm(`${edit.name} löschen?`)) return;
            setEdit(null);
            api.deleteDateEvent(edit.id).then(load).catch(fail("Nicht gelöscht"));
          }}
        />
      )}
    </section>
  );
}

function EventDialog({ event, onSave, onDelete, onClose }: { event: DateEvent; onSave: (fields: Omit<DateEvent, "id">) => void; onDelete: () => void; onClose: () => void }) {
  const [form, setForm] = useState({ art: event.art, name: event.name, datum: event.datum, notiz: event.notiz, eingeloest: event.eingeloest });
  const gutschein = form.art === "gutschein";
  return (
    <Dialog title={gutschein ? "Gutschein" : "Event"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) onSave(form);
        }}
      >
        <div className="seg seg-small date-art" role="group" aria-label="Art">
          <button type="button" className={gutschein ? "" : "active"} aria-pressed={!gutschein} onClick={() => setForm({ ...form, art: "event" })}>
            Event
          </button>
          <button type="button" className={gutschein ? "active" : ""} aria-pressed={gutschein} onClick={() => setForm({ ...form, art: "gutschein" })}>
            Gutschein
          </button>
        </div>
        <label className="field">
          <span>Was</span>
          <input value={form.name} required maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="field">
          <span>{gutschein ? "Gültig bis" : "Datum"}</span>
          <input type="date" required={!gutschein} value={form.datum} onChange={(e) => setForm({ ...form, datum: e.target.value })} />
        </label>
        <label className="field">
          <span>Notiz</span>
          <textarea rows={2} maxLength={1000} value={form.notiz} placeholder="Uhrzeit, Ort, Code, wo es liegt …" onChange={(e) => setForm({ ...form, notiz: e.target.value })} />
        </label>
        {gutschein && (
          <button
            type="button"
            className="ghost-btn gift-give-btn"
            disabled={!form.name.trim()}
            onClick={() => {
              if (form.eingeloest && !window.confirm("Doch nicht eingelöst?")) return;
              if (!form.eingeloest) feiern("herz", form.name.trim(), "Eingelöst");
              onSave({ ...form, eingeloest: !form.eingeloest });
            }}
          >
            <i className={`bi ${form.eingeloest ? "bi-arrow-counterclockwise" : "bi-check2"}`} /> {form.eingeloest ? "Doch nicht eingelöst" : "Eingelöst"}
          </button>
        )}
        <div className="actions">
          <button type="button" className="btn danger" onClick={onDelete}>
            Löschen
          </button>
          <span className="spacer" />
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
