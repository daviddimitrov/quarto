import { type CSSProperties, useEffect, useRef, useState } from "react";

import { funken, welle } from "./funken";
import { farben, kartenEinschlag } from "./Kombo";
import { frei } from "./logic";
import type { TodoState } from "./store";
import type { Task } from "./types";

/** So lange leuchtet die abgehakte Karte, bevor sie zuklappt. Kürzer als UNDO_MS, damit Rückgängig bis zum Schluss geht. */
const LEUCHT_MS = 4200;

/**
 * Abgehakte Aufgabe an ihrem alten Platz: In ihr schlägt ein kleiner Blitz in der Farbe der Kombo-Stufe ein, groß
 * steht da die freie Zeit bis zum nächsten Mal, ohne Rhythmus „Geschafft“. Ohne data-id, damit sie beim Ziehen nicht mitzählt.
 */
export function LohnKarte({ task, state, stufe: aktuell, onUndo, onEnde }: { task: Task; state: TodoState; stufe: number; onUndo: () => void; onEnde: () => void }) {
  const [{ zahl, text }] = useState(() => frei(task, Date.now(), state.today ?? [], state.done));
  // Die Karte behält ihre Stufe, auch wenn danach schon die nächste läuft
  const [stufe] = useState(aktuell);
  const karte = useRef<HTMLDivElement>(null);
  const ende = useRef(onEnde);
  ende.current = onEnde;
  useEffect(() => {
    const row = karte.current;
    if (!row) return;
    const r = row.getBoundingClientRect();
    welle(r.left + 30, r.top + r.height / 2, 190);
    funken(r.left + 30, r.top + r.height / 2, 14 + Math.min(stufe, 7) * 4, 100);
    kartenEinschlag(row, stufe);
    const timer = setTimeout(() => {
      row.style.overflow = "hidden";
      const h = `${row.offsetHeight}px`;
      row.animate([{ height: h, minHeight: h }, { height: 0, minHeight: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginBottom: "-8px" }], { duration: 260, easing: "ease-in-out", fill: "forwards" }).onfinish = () => ende.current();
    }, LEUCHT_MS);
    return () => clearTimeout(timer);
  }, [stufe]);
  // Nur die letzte Aktion lässt sich zurücknehmen
  const zurueck = state.pending?.action === "done" && state.pending.ids.includes(String(task.id));
  const [a, c] = farben(stufe);
  return (
    <div ref={karte} className="row lohn" style={{ "--a": a, "--b": c, "--s": Math.min(stufe, 7) } as CSSProperties}>
      <div className="lohn-glanz" role="status">
        <span className="lohn-zahl" aria-hidden="true">
          {zahl ?? <i className="bi bi-check-lg" />}
        </span>
        <span className="lohn-text">
          {zahl && <span className="lohn-vorlesen">{zahl} </span>}
          {text}
          <small>{task.name}</small>
        </span>
        {zurueck && (
          <button type="button" className="undo-x" aria-label="Rückgängig" onClick={onUndo}>
            <i className="bi bi-arrow-counterclockwise" />
          </button>
        )}
      </div>
    </div>
  );
}
