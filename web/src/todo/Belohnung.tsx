import { useEffect, useRef, useState } from "react";

import { frei } from "./logic";
import type { TodoState } from "./store";
import type { Task } from "./types";

const FARBEN = ["#5B8CFF", "#7B6CF6", "#B37BFF", "#EC4FA8", "#FF7A45", "#FFD36B"];
/** So lange leuchtet die abgehakte Karte, bevor sie zuklappt. Kürzer als UNDO_MS, damit Rückgängig bis zum Schluss geht. */
const LEUCHT_MS = 4200;

/** Ein Lichtteil über der ganzen Seite, das sich nach seiner Animation selbst entfernt. */
function licht(className: string, x: number, y: number, size: number, farbe: string, frames: Keyframe[], options: KeyframeAnimationOptions): HTMLElement {
  const e = document.createElement("div");
  e.className = className;
  e.setAttribute("aria-hidden", "true");
  Object.assign(e.style, { left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px`, color: farbe });
  document.body.append(e);
  e.animate(frames, { fill: "both", ...options }).onfinish = () => e.remove();
  return e;
}

export function funken(x: number, y: number, anzahl: number, weite: number) {
  for (let i = 0; i < anzahl; i++) {
    const winkel = ((i + Math.random() / 2) / anzahl) * 2 * Math.PI;
    const d = weite * (0.45 + Math.random() * 0.75);
    const [dx, dy] = [Math.cos(winkel) * d, Math.sin(winkel) * d];
    licht("lohn-funke", x, y, 3 + Math.random() * 5, FARBEN[i % FARBEN.length], [
      { transform: "none", opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px)`, opacity: 1, offset: 0.55, easing: "ease-in" },
      { transform: `translate(${dx * 1.12}px, ${dy + 38}px) scale(0)`, opacity: 0 },
    ], { duration: 650 + Math.random() * 450, easing: "cubic-bezier(.1, .8, .3, 1)" });
  }
}

export function welle(x: number, y: number, size: number) {
  licht("lohn-welle", x, y, size, "#fff", [{ transform: "scale(.08)", opacity: 1 }, { transform: "none", opacity: 0 }], { duration: 560, easing: "cubic-bezier(.1, .7, .3, 1)" });
}

/**
 * Abgehakte Aufgabe an ihrem alten Platz: Sie füllt sich vom Haken aus mit Licht, die freie Zeit bis zum nächsten Mal
 * zählt groß hoch, ohne Rhythmus steht da „Geschafft“. Ohne data-id, damit sie beim Ziehen nicht mitzählt.
 */
export function LohnKarte({ task, state, onUndo, onEnde }: { task: Task; state: TodoState; onUndo: () => void; onEnde: () => void }) {
  const [{ zahl, text }] = useState(() => frei(task, Date.now(), state.today ?? [], state.done));
  const [stand, setStand] = useState(zahl ? 0 : null);
  const karte = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const ende = useRef(onEnde);
  ende.current = onEnde;
  useEffect(() => {
    const row = karte.current;
    if (!row) return;
    const r = row.getBoundingClientRect();
    welle(r.left + 30, r.top + r.height / 2, 190);
    funken(r.left + 30, r.top + r.height / 2, 20, 100);
    const timer = setTimeout(() => {
      const h = `${row.offsetHeight}px`;
      row.animate([{ height: h, minHeight: h }, { height: 0, minHeight: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginBottom: "-8px" }], { duration: 260, easing: "ease-in-out", fill: "forwards" }).onfinish = () => ende.current();
    }, LEUCHT_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (stand === null || stand === zahl) {
      const r = ref.current?.getBoundingClientRect();
      if (r) funken(r.left + r.width / 2, r.top + r.height / 2, 24, 110);
      return;
    }
    const timer = setTimeout(() => setStand(stand + 1), stand ? 55 + stand * 14 : 140);
    return () => clearTimeout(timer);
  }, [stand, zahl]);
  // Nur die letzte Aktion lässt sich zurücknehmen
  const zurueck = state.pending?.action === "done" && state.pending.ids.includes(String(task.id));
  return (
    <div ref={karte} className="row lohn">
      <div className="lohn-glanz" role="status">
        <span ref={ref} key={stand} className={`lohn-zahl${stand === zahl ? " voll" : ""}`} aria-hidden="true">
          {stand ?? <i className="bi bi-check-lg" />}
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
