import { useEffect, useRef, useState, type FormEvent } from "react";

import { areaHash } from "../area";
import type { EinkaufApi, State as EinkaufState } from "../einkauf/api";
import { Dialog } from "../todo/dialogs";
import type { TodoStore } from "../todo/store";
import { AssistentError, type AssistentApi } from "./api";
import { budgetText, buildKontext, schritte, type Aktion, type Plan } from "./logic";
import "./assistent.css";

/** Nach Änderungen an der Einkaufsliste, damit eine offene Einkauf-Ansicht neu lädt (EinkaufStore.start). */
export const EINKAUF_CHANGED = "quarto:einkauf-geaendert";

type Phase = { kind: "eingabe" } | { kind: "denkt" } | { kind: "plan"; plan: Plan; einkauf: EinkaufState | null } | { kind: "fehler"; text: string };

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

function AssistentDialog({ api, todo, einkauf, onClose }: { api: AssistentApi; todo: TodoStore; einkauf: EinkaufApi; onClose: () => void }) {
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "eingabe" });
  const [aus, setAus] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);

  const fragen = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setPhase({ kind: "denkt" });
    try {
      // Frischer Stand, damit der Assistent mit den richtigen IDs plant
      const [, state] = await Promise.all([todo.load(), einkauf.state().catch(() => null)]);
      const s = todo.getState();
      const kontext = buildKontext({ today: todo.openToday(), long: s.long ?? [], evergreens: s.evergreens }, state);
      const plan = await api.plan(text.trim(), kontext);
      setAus(new Set());
      setPhase({ kind: "plan", plan, einkauf: state });
    } catch (err) {
      setPhase({ kind: "fehler", text: err instanceof AssistentError ? err.message : "Das hat nicht geklappt." });
    }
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

  return (
    <Dialog title="Assistent" onClose={onClose}>
      {phase.kind !== "plan" && (
        <form onSubmit={fragen} className="assistent-form">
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
/** Schwebender Knopf mit Funken im Logo-Verlauf, unten rechts über allen Bereichen. */
export function AssistentFab({ api, todo, einkauf }: { api: AssistentApi; todo: TodoStore; einkauf: EinkaufApi }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="assistent-fab" aria-label="Assistent" title="Assistent" onClick={() => setOpen(true)}>
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path className="funke gross" d="M14 4c.9 5.6 3.4 8.1 9 9-5.6.9-8.1 3.4-9 9-.9-5.6-3.4-8.1-9-9 5.6-.9 8.1-3.4 9-9z" />
          <path className="funke klein" d="M24.5 17.5c.45 2.6 1.4 3.55 4 4-2.6.45-3.55 1.4-4 4-.45-2.6-1.4-3.55-4-4 2.6-.45 3.55-1.4 4-4z" />
          <circle className="funke punkt" cx="24" cy="7" r="1.6" />
        </svg>
      </button>
      {open && <AssistentDialog api={api} todo={todo} einkauf={einkauf} onClose={() => setOpen(false)} />}
    </>
  );
}
