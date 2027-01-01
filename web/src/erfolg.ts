/** Erfolgs-Animationen über dem ganzen Bildschirm, auf Canvas gezeichnet. Ein Tipp überspringt sie. */
import "./erfolg.css";
import { Buehne, federn, grenze } from "./erfolgBuehne";
import { SZENEN } from "./erfolgSzenen";
import { reducedMotion } from "./motion";

/** So lange verdeckt eine Animation die Seite, in Millisekunden. */
export const ERFOLG_MS = 3000;
const EINBLENDEN = 200;
/** Noch lesbar. Was dann nicht passt, endet mit drei Punkten. */
const KLEINSTE_SCHRIFT = 14;

/** Spielt eine Szene mit Titel und kleiner Zeile darunter. `verdeckt` läuft, sobald die Seite darunter nicht mehr zu sehen ist. */
export function feiern(szene: keyof typeof SZENEN, titel: string, zeile: string, verdeckt?: () => void): void {
  // Ein modaler Dialog liegt auch über offenen Blättern, eine feste Ebene läge darunter
  const ebene = document.createElement("dialog");
  ebene.className = "erfolg";
  // Titel in den Farben der Szene, nicht des Bereichs
  ebene.style.setProperty("--gr", `linear-gradient(120deg, ${SZENEN[szene].farben.slice(0, 3).join(", ")})`);
  ebene.setAttribute("aria-label", zeile);
  const canvas = document.createElement("canvas");
  const text = document.createElement("div");
  text.className = "erfolg-wort";
  text.setAttribute("role", "status");
  const name = document.createElement("b");
  name.textContent = titel;
  const klein = document.createElement("span");
  klein.textContent = zeile;
  text.append(name, klein);
  ebene.append(canvas, text);
  document.body.append(ebene);
  ebene.showModal();
  // Lange Texte werden kleiner, statt umzubrechen
  for (const el of [name, klein]) {
    const platz = el.clientWidth / el.scrollWidth;
    if (platz < 1) el.style.fontSize = `${Math.max(KLEINSTE_SCHRIFT, Math.floor(parseFloat(getComputedStyle(el).fontSize) * platz))}px`;
  }

  let aus = false;
  const ende = () => {
    if (aus) return;
    aus = true;
    ebene.classList.add("geht");
    setTimeout(() => ebene.remove(), 400);
  };
  ebene.oncancel = (e) => {
    e.preventDefault();
    ende();
  };
  ebene.animate([{ opacity: 0 }, { opacity: 1 }], { duration: EINBLENDEN });
  // Zeitgeber statt Animationsende: im Hintergrund hält der Browser Animationen an
  setTimeout(() => {
    verdeckt?.();
    ebene.onclick = ende;
  }, EINBLENDEN);

  const wort = (q: number, oben: string) => {
    text.style.top = oben;
    text.style.opacity = String(grenze(q * 3));
    text.style.transform = `scale(${0.5 + 0.5 * federn(q)})`;
  };
  const g = canvas.getContext("2d");
  if (!g || reducedMotion()) {
    wort(1, "42%");
    setTimeout(ende, ERFOLG_MS / 2);
    return;
  }
  setTimeout(ende, ERFOLG_MS);
  const [w, h, dichte] = [ebene.clientWidth, ebene.clientHeight, Math.min(2, window.devicePixelRatio || 1)];
  canvas.width = w * dichte;
  canvas.height = h * dichte;
  const bild = SZENEN[szene].szene(new Buehne(g, w, h, SZENEN[szene].farben, wort, ebene));
  const start = performance.now();
  let zuletzt = start;
  const weiter = (jetzt: number) => {
    if (!ebene.isConnected) return;
    // Auch das Beben des letzten Bildes zurücksetzen
    g.setTransform(dichte, 0, 0, dichte, 0, 0);
    g.clearRect(0, 0, w, h);
    bild(Math.max(0, jetzt - start) / 1000, Math.min(0.04, Math.max(0, jetzt - zuletzt) / 1000));
    zuletzt = jetzt;
    requestAnimationFrame(weiter);
  };
  requestAnimationFrame(weiter);
}
