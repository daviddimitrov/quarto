import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { areaHash } from "../area";
import type { EinkaufApi, State as EinkaufState } from "../einkauf/api";
import { Dialog } from "../todo/dialogs";
import type { TodoStore } from "../todo/store";
import { AssistentError, type AssistentApi } from "./api";
import { Aufnahme } from "./aufnahme";
import { budgetText, buildKontext, schritte, type Aktion, type Plan } from "./logic";
import "./assistent.css";

/** Nach Änderungen an der Einkaufsliste, damit eine offene Einkauf-Ansicht neu lädt (EinkaufStore.start). */
export const EINKAUF_CHANGED = "quarto:einkauf-geaendert";

type Phase =
  | { kind: "hoert" }
  | { kind: "eingabe"; hinweis?: string }
  | { kind: "denkt"; gesprochen: boolean }
  | { kind: "plan"; plan: Plan; einkauf: EinkaufState | null }
  | { kind: "fehler"; text: string };

/** Startet eine Aufnahme. Nur direkt aus einem Tipp aufrufen (iOS). Kurzes Summen, wo das Gerät es kann. */
function neueAufnahme(): Aufnahme | null {
  if (!Aufnahme.moeglich()) return null;
  const a = new Aufnahme();
  a.start();
  navigator.vibrate?.(15);
  return a;
}

async function einkaufAusfuehren(api: EinkaufApi, aktionen: Aktion[], state: EinkaufState | null) {
  for (const a of aktionen) {
    if (a.typ === "einkauf_neu") await api.addLine({ name: a.name, qty: a.menge, unit: a.einheit });
    else if (a.typ === "einkauf_abhaken") {
      const group = state?.list.find((g) => g.key === a.ref);
      if (group) await api.checkLines(group.ids, true);
    } else if (a.typ === "vorrat_auf_liste") await api.toggleStaple(a.ref, true);
    else if (a.typ === "rezept_einplanen") await api.activateMeal(a.ref);
  }
}

function AssistentDialog({
  api,
  todo,
  einkauf,
  aufnahme: erste,
  onClose: zu,
}: {
  api: AssistentApi;
  todo: TodoStore;
  einkauf: EinkaufApi;
  aufnahme: Aufnahme | null;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>(erste ? { kind: "hoert" } : { kind: "eingabe" });
  const [aufnahme, setAufnahme] = useState<Aufnahme | null>(erste);
  const [aus, setAus] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const welle = useRef<HTMLButtonElement>(null);
  // Beim Schließen das Mikrofon sofort freigeben
  const onClose = () => {
    aufnahme?.abbrechen();
    zu();
  };

  useEffect(() => {
    if (phase.kind === "eingabe") input.current?.focus();
  }, [phase.kind]);

  const fragen = async (eingabe: string | { audio: string }) => {
    setPhase({ kind: "denkt", gesprochen: typeof eingabe !== "string" });
    try {
      // Frischer Stand, damit der Assistent mit den richtigen IDs plant
      const [, state] = await Promise.all([todo.load(), einkauf.state().catch(() => null)]);
      const s = todo.getState();
      const kontext = buildKontext({ today: todo.openToday(), long: s.long ?? [], evergreens: s.evergreens }, state);
      const plan = await api.plan(eingabe, kontext);
      setAus(new Set());
      if (plan.text) setText(plan.text);
      setPhase({ kind: "plan", plan, einkauf: state });
    } catch (err) {
      const msg = err instanceof AssistentError ? err.message : "Das hat nicht geklappt.";
      setPhase(typeof eingabe === "string" ? { kind: "fehler", text: msg } : { kind: "eingabe", hinweis: msg });
    }
  };

  // Laufende Aufnahme: Lautstärke in die Animation, am Ende fragen
  useEffect(() => {
    if (!aufnahme) return;
    aufnahme.onLevel = (level) => welle.current?.style.setProperty("--level", level.toFixed(2));
    let aktiv = true;
    void aufnahme.fertig.then((ende) => {
      if (!aktiv) return;
      if ("audio" in ende) void fragen({ audio: ende.audio });
      else if (ende.fehler) setPhase({ kind: "eingabe", hinweis: ende.fehler });
    });
    return () => {
      aktiv = false;
    };
    // fragen hängt nur an stabilen Props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aufnahme]);

  // Escape schließt auch den Schleier (den Dialog schließt der Browser selbst)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (phase.kind === "hoert" || phase.kind === "denkt")) onClose();
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  });

  const sprechen = () => {
    const a = neueAufnahme();
    if (!a) return;
    setAufnahme(a);
    setPhase({ kind: "hoert" });
  };

  const tippen = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) void fragen(text.trim());
  };

  const ausfuehren = async (plan: Plan, state: EinkaufState | null) => {
    const gewaehlt = plan.aktionen.filter((_, i) => !aus.has(i));
    const s = schritte(gewaehlt);
    setBusy(true);
    try {
      s.neu.forEach((line) => todo.quickAdd(line));
      s.evergreens.forEach((id) => todo.evergreenToToday(id));
      s.run.forEach(([action, ids]) => todo.run(action, ids));
      if (s.einkauf.length) {
        await einkaufAusfuehren(einkauf, s.einkauf, state);
        window.dispatchEvent(new Event(EINKAUF_CHANGED));
      }
      // Dorthin, wo sich etwas geändert hat. Bei Aufgaben steht dort auch Rückgängig.
      const todoGeaendert = s.neu.length + s.evergreens.length + s.run.length > 0;
      window.location.hash = areaHash(todoGeaendert ? "todo" : "einkauf");
      onClose();
    } catch {
      setBusy(false);
      setPhase({ kind: "fehler", text: "Nicht alles hat geklappt. Schau bitte in der Liste nach." });
    }
  };

  // Sprechen und Nachdenken: nur die Funken auf einem dunklen Schleier über allem, ohne Kasten
  if (phase.kind === "hoert" || (phase.kind === "denkt" && phase.gesprochen)) {
    const hoert = phase.kind === "hoert";
    // Per Portal an <body>: Die Tab-Leiste hat backdrop-filter, darin wäre „fixed“ nur so groß wie die Leiste
    return createPortal(
      <div
        className="assistent-layer"
        role="dialog"
        aria-modal="true"
        aria-label="Assistent"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <button
          type="button"
          ref={welle}
          className={`assistent-welle${hoert ? "" : " denkt"}`}
          aria-label={hoert ? "Fertig gesprochen" : "Denkt nach"}
          onClick={() => aufnahme?.stop()}
          disabled={!hoert}
        >
          <Funken />
        </button>
        <p className="sr-only" role="status">
          {hoert ? "Ich höre zu" : "Denkt nach"}
        </p>
      </div>,
      document.body,
    );
  }

  return (
    <Dialog title="Assistent" onClose={onClose}>
      {(phase.kind === "eingabe" || phase.kind === "fehler" || (phase.kind === "denkt" && !phase.gesprochen)) && (
        <form onSubmit={tippen} className="assistent-form">
          {phase.kind === "eingabe" && phase.hinweis && <p className="assistent-hinweis">{phase.hinweis}</p>}
          <textarea
            ref={input}
            rows={3}
            value={text}
            placeholder="z. B. Milch und Eier auf die Liste, und erinner mich Freitag an die Steuer"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            disabled={phase.kind === "denkt"}
          />
          {phase.kind === "fehler" && <p className="assistent-fehler">{phase.text}</p>}
          <div className="actions">
            {Aufnahme.moeglich() && (
              <button type="button" className="btn assistent-mikro" onClick={sprechen} disabled={phase.kind === "denkt"} aria-label="Sprechen">
                <i className="bi bi-mic-fill" />
              </button>
            )}
            <button type="button" className="btn" onClick={onClose}>
              Schließen
            </button>
            <button type="submit" className="btn primary" disabled={phase.kind === "denkt" || !text.trim()}>
              {phase.kind === "denkt" ? "Denkt nach …" : "Fragen"}
            </button>
          </div>
        </form>
      )}
      {phase.kind === "plan" && (
        <div className="assistent-plan">
          {phase.plan.text && <p className="assistent-gehoert">„{phase.plan.text}“</p>}
          <p className="assistent-antwort">{phase.plan.antwort}</p>
          {phase.plan.aktionen.length > 0 && (
            <ul className="assistent-aktionen">
              {phase.plan.aktionen.map((a, i) => (
                <li key={`${a.typ}-${i}`}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!aus.has(i)}
                      onChange={() => {
                        const next = new Set(aus);
                        if (next.has(i)) next.delete(i);
                        else next.add(i);
                        setAus(next);
                      }}
                    />
                    <span>{a.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <p className="assistent-budget">{budgetText(phase.plan.budget)}</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setPhase({ kind: "eingabe" })} disabled={busy}>
              Ändern
            </button>
            {phase.plan.aktionen.length > 0 ? (
              <button
                type="button"
                className="btn primary"
                disabled={busy || aus.size === phase.plan.aktionen.length}
                onClick={() => void ausfuehren(phase.plan, phase.einkauf)}
              >
                Ausführen
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={onClose}>
                Fertig
              </button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** Knopf in Tab-Leiste und Seitenleiste, öffnet den Assistenten über jedem Bereich. */
/** Funken, weiß gefüllt (im Kreis beim Zuhören). */
function Funken() {
  return (
    <svg viewBox="0 0 32 32" className="funken" aria-hidden="true">
      <path className="funke gross" d="M14 4c.9 5.6 3.4 8.1 9 9-5.6.9-8.1 3.4-9 9-.9-5.6-3.4-8.1-9-9 5.6-.9 8.1-3.4 9-9z" />
      <path className="funke klein" d="M24.5 17.5c.45 2.6 1.4 3.55 4 4-2.6.45-3.55 1.4-4 4-.45-2.6-1.4-3.55-4-4 2.6-.45 3.55-1.4 4-4z" />
      <circle className="funke punkt" cx="24" cy="7" r="1.6" />
    </svg>
  );
}

/** Funken als Linie im Verlauf des Logos (Lila, Pink, Orange), für Tab-Leiste und Seitenleiste. */
function FunkenLinie() {
  const id = `funken-${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 32 32" className="funken-linie" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7b6cf6" />
          <stop offset=".55" stopColor="#ec4fa8" />
          <stop offset="1" stopColor="#ffa84d" />
        </linearGradient>
      </defs>
      <g fill="none" stroke={`url(#${id})`} strokeWidth="2.2" strokeLinejoin="round">
        <path d="M13 4.5c.9 5.4 3.2 7.7 8.6 8.6-5.4.9-7.7 3.2-8.6 8.6-.9-5.4-3.2-7.7-8.6-8.6 5.4-.9 7.7-3.2 8.6-8.6z" />
        <path d="M24 19c.5 2.6 1.5 3.6 4.1 4.1-2.6.5-3.6 1.5-4.1 4.1-.5-2.6-1.5-3.6-4.1-4.1 2.6-.5 3.6-1.5 4.1-4.1z" />
      </g>
      <circle cx="24.5" cy="6.5" r="1.8" fill={`url(#${id})`} />
    </svg>
  );
}

/** Eintrag „Assistent“ in Tab-Leiste (iPhone) und Seitenleiste (Mac). Ein Tipp hört sofort zu. */
export function AssistentButton({ className, api, todo, einkauf }: { className: string; api: AssistentApi; todo: TodoStore; einkauf: EinkaufApi }) {
  // null: zu. Sonst offen, mit der Aufnahme, die der Tipp gestartet hat (oder ohne, wenn es kein Mikrofon gibt)
  const [open, setOpen] = useState<{ aufnahme: Aufnahme | null } | null>(null);
  return (
    <>
      <button type="button" className={`${className} assistent-eintrag`} onClick={() => setOpen({ aufnahme: neueAufnahme() })}>
        <i className="funken-i">
          <FunkenLinie />
        </i>
        <span>Assistent</span>
      </button>
      {open && <AssistentDialog api={api} todo={todo} einkauf={einkauf} aufnahme={open.aufnahme} onClose={() => setOpen(null)} />}
    </>
  );
}
