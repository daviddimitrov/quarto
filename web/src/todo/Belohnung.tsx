import { useEffect, useRef, useState } from "react";

import { frei } from "./logic";
import type { Pending, TodoState } from "./store";
import type { Task } from "./types";

const FARBEN = ["#5B8CFF", "#7B6CF6", "#B37BFF", "#EC4FA8", "#FF7A45", "#FFD36B"];
/** So lange braucht die Lichtkugel vom Haken bis zur Meldung, danach wird abgehakt. */
export const FLUG_MS = 500;
const START_MS = 140;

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

function funken(x: number, y: number, anzahl: number, weite: number) {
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

function welle(x: number, y: number, size: number) {
  licht("lohn-welle", x, y, size, "#fff", [{ transform: "scale(.08)", opacity: 1 }, { transform: "none", opacity: 0 }], { duration: 560, easing: "cubic-bezier(.1, .7, .3, 1)" });
}

/** Beim Abhaken: Funken am Haken, die Karte klappt zu, eine Lichtkugel mit Schweif fliegt zur Meldung unten. */
export function flieg(id: string) {
  const row = document.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`);
  const check = row?.querySelector(".check")?.getBoundingClientRect();
  if (!row || !check) return;
  const [x, y] = [check.left + check.width / 2, check.top + check.height / 2];
  welle(x, y, 120);
  funken(x, y, 8, 60);
  const h = `${row.offsetHeight}px`;
  row.animate([{ height: h, minHeight: h }, { height: 0, minHeight: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginBottom: "-8px" }], { duration: 260, delay: START_MS, easing: "ease-in-out", fill: "forwards" });
  // Ziel ist die Zahl in der Meldung, die erst nach dem Flug erscheint
  const zx = window.innerWidth / 2 - Math.min(440, window.innerWidth - 24) / 2 + 50;
  const zy = window.innerHeight - (window.innerWidth < 900 ? 150 : 70);
  const bahn = (t: number) => `translate(${(zx - x) * t * t + Math.sin(t * Math.PI) * 46}px, ${(zy - y) * t}px)`;
  for (let i = 0; i < 9; i++) {
    const frames = Array.from({ length: 13 }, (_, k) => ({ transform: `${bahn(k / 12)} scale(${1 - i * 0.09})`, opacity: 1 - i * 0.1 }));
    licht(i ? "lohn-funke" : "lohn-funke lohn-kugel", x, y, i ? 12 : 18, "#9D8CFF", frames, { duration: FLUG_MS - START_MS, delay: START_MS + i * 14, easing: "cubic-bezier(.5, 0, .8, .7)", fill: "none" }).style.zIndex = String(86 - i);
  }
}

/** Meldung nach dem Abhaken: Die freie Zeit bis zum nächsten Mal zählt groß hoch, Einmaliges ist für immer weg. */
export function Lohn({ pending, task, state, onUndo }: { pending: Pending; task: Task; state: TodoState; onUndo: () => void }) {
  const [{ zahl, text }] = useState(() => frei(task, Date.now(), state.today ?? [], state.done));
  const [stand, setStand] = useState(zahl ? 0 : null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (stand === null || stand === zahl) {
      const r = ref.current?.getBoundingClientRect();
      if (r) funken(r.left + r.width / 2, r.top + r.height / 2, 22, 120);
      return;
    }
    const timer = setTimeout(() => setStand(stand + 1), stand ? 55 + stand * 14 : 140);
    return () => clearTimeout(timer);
  }, [stand, zahl]);
  return (
    <div className="toast run lohn" role="status" style={{ ["--toast-ms" as string]: `${pending.ms}ms` }}>
      <span ref={ref} key={stand} className={`lohn-zahl${stand === zahl ? " voll" : ""}`} aria-hidden="true">
        {stand ?? <i className="bi bi-check-lg" />}
      </span>
      <span className="lohn-text">
        {zahl && <span className="lohn-vorlesen">{zahl} </span>}
        {text}
        <small>{task.name}</small>
      </span>
      <button type="button" className="undo-x" aria-label="Rückgängig" onClick={onUndo}>
        <i className="bi bi-arrow-counterclockwise" />
      </button>
      <span className="toast-bar" />
    </div>
  );
}
