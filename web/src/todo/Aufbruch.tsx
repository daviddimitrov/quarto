import { useEffect, useRef, useState } from "react";

import type { TodoApi } from "./api";
import {
  applyStep,
  chipNames,
  durationOptions,
  editFromStep,
  editFromTemplate,
  gapText,
  pickDuration,
  planComplete,
  removeStep,
  setArrival,
  timeline,
  tomorrowIso,
  type StepEdit,
} from "./aufbruch";
import { isoDate, startOfToday } from "./dates";
import type { TodoStore } from "./store";
import type { AufbruchData } from "./types";

const EMPTY: AufbruchData = { plan: null, steps: [], before: {} };
const CACHE = "aufbruchData";

const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

/** Aufbruch: Ankunft eingeben, dann rückwärts planen, was davor kommt. */
export function Aufbruch({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [data, setData] = useState<AufbruchData>(() => store.cached<AufbruchData>(CACHE) ?? EMPTY);
  const [edit, setEdit] = useState<StepEdit | null>(null);
  const [start, setStart] = useState({ date: tomorrowIso(), arrival: "" });
  const [, tick] = useState(0);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .aufbruchData()
      .then((d) => {
        setData(d);
        store.remember(CACHE, d);
      })
      .catch(() => undefined);
    // Timeline und „nächster Schritt“ laufen mit der Uhr mit
    const timer = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, [api, store]);

  const save = (next: AufbruchData) => {
    setData(next);
    store.remember(CACHE, next);
    store.setAufbruch(next.plan);
    api.saveAufbruch(next.plan).catch(() => window.alert("Plan konnte nicht gespeichert werden."));
  };

  const plan = data.plan;
  if (!plan) {
    return (
      <section className="aufbruch">
        <form
          className="ab-start"
          onSubmit={(e) => {
            e.preventDefault();
            save({ ...data, plan: { date: start.date, arrival: start.arrival, steps: [] } });
          }}
        >
          <p className="muted small">Wann musst du wo sein? Von dort aus planst du rückwärts.</p>
          <div className="grid2">
            <label className="field">
              <span>Tag</span>
              <input type="date" required value={start.date} onChange={(e) => setStart({ ...start, date: e.target.value })} />
            </label>
            <label className="field">
              <span>Ankunft</span>
              <input type="time" required value={start.arrival} onChange={(e) => setStart({ ...start, arrival: e.target.value })} />
            </label>
          </div>
          <button type="submit" className="btn primary">
            Planen
          </button>
        </form>
      </section>
    );
  }

  const first = plan.steps[0];
  const rows = timeline(plan, isoDate(startOfToday()), nowMinutes());
  const saveStep = () => {
    if (!edit) return;
    const next = applyStep(data, edit);
    if (!next) return;
    setEdit(null);
    save(next);
  };
  const dateLabel = new Date(`${plan.date}T12:00`).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "short" });

  return (
    <section className="aufbruch">
      <div className="ab-hero">
        <span className="muted small">{first ? first.name : "Ankunft"}</span>
        <span className="mono">{first ? first.start : plan.arrival}</span>
      </div>

      {!edit && !planComplete(plan) && (
        <div className="ab-ask">
          <div className="section-head static">
            <span>Was kommt davor?</span>
            <span className="rule" />
          </div>
          <div className="chips">
            {chipNames(data).map((n) => (
              <button key={n} type="button" className="chip-btn" onClick={() => setEdit(editFromTemplate(data, n))}>
                <i className="bi bi-plus" />
                {n}
              </button>
            ))}
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                setEdit(editFromTemplate(data, null));
                setTimeout(() => nameRef.current?.focus(), 0);
              }}
            >
              <i className="bi bi-pencil" />
              Neu
            </button>
          </div>
        </div>
      )}

      {edit && (
        <div className="ab-picker">
          <div className="ab-picker-head">
            <input type="text" aria-label="Schritt" maxLength={40} value={edit.name} ref={nameRef} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <div className="seg seg-small ab-mode">
              <button type="button" className={edit.mode === "dur" ? "active" : ""} onClick={() => setEdit({ ...edit, mode: "dur" })}>
                Dauer
              </button>
              <button type="button" className={edit.mode === "fixed" ? "active" : ""} onClick={() => setEdit({ ...edit, mode: "fixed" })}>
                Startet um
              </button>
            </div>
          </div>
          {edit.mode === "fixed" && (
            <div className="ab-fixed-row">
              <input type="time" aria-label="Startzeit" value={edit.fixedTime} onChange={(e) => setEdit({ ...edit, fixedTime: e.target.value })} />
              <span className="muted small">Dauer optional</span>
            </div>
          )}
          <div className="chips">
            {durationOptions(edit.minutes).map((m) => (
              <button key={m} type="button" className={`chip-btn${m === edit.minutes ? " picked" : ""}`} onClick={() => setEdit(pickDuration(edit, m))}>
                {m} min
              </button>
            ))}
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                const min = window.prompt("Dauer in Minuten", edit.minutes ? String(edit.minutes) : "");
                if (min != null && /^\d+$/.test(min.trim())) setEdit(pickDuration(edit, Number(min)));
              }}
            >
              andere
            </button>
          </div>
          <div className="actions">
            <button type="button" className="btn primary" onClick={saveStep}>
              {edit.index == null ? "Hinzufügen" : "Speichern"}
            </button>
            <button type="button" className="btn" onClick={() => setEdit(null)}>
              Abbrechen
            </button>
            {edit.index != null && (
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  save(removeStep(data, edit.index as number));
                  setEdit(null);
                }}
              >
                Löschen
              </button>
            )}
          </div>
        </div>
      )}

      <div className="list ab-timeline">
        <div className="muted small">{dateLabel}</div>
        {rows.map((r) => (
          <div key={`${r.kind}-${r.index}`}>
            <button
              type="button"
              className={`ab-row${r.kind === "arrival" ? " ab-arrival" : ""}${r.next ? " ab-next" : ""}${r.past ? " ab-past" : ""}`}
              onClick={() => {
                if (r.kind === "step") {
                  setEdit(editFromStep(plan, r.index));
                  return;
                }
                const time = window.prompt("Ankunft (HH:MM)", plan.arrival);
                const next = time ? setArrival(data, time) : null;
                if (next) save(next);
              }}
            >
              <span className="ab-time">{r.start}</span>
              <span className="ab-name">{r.name}</span>
              <span className="ab-dur">{r.dur}</span>
            </button>
            {gapText(r.gap) && <div className={`ab-gap${r.gap < 0 ? " tight" : ""}`}>{gapText(r.gap)}</div>}
          </div>
        ))}
      </div>
      <div className="actions ab-foot">
        <button
          type="button"
          className="ghost-btn"
          onClick={() => {
            if (!window.confirm("Plan verwerfen und neu anfangen?")) return;
            setStart({ date: tomorrowIso(), arrival: "" });
            save({ ...data, plan: null });
          }}
        >
          <i className="bi bi-arrow-counterclockwise" /> Neuer Plan
        </button>
      </div>
    </section>
  );
}
