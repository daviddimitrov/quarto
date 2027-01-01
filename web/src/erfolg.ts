/** Erfolgs-Animationen über dem ganzen Bildschirm, auf Canvas gezeichnet. Ein Tipp überspringt sie.
 *  Entwürfe: /mnt/project-files/design/gekocht-animation/. */
import "./erfolg.css";
import { reducedMotion } from "./motion";

const FARBEN = ["#FFD36B", "#FFA84D", "#FF7A45", "#EC4FA8", "#FFF1C9"];
const DAMPF = "#C9A9E6";

interface Teil {
  x: number;
  y: number;
  vx: number;
  vy: number;
  s: number;
  farbe: string;
  dauer: number;
  alter: number;
  fall: number;
  bremse: number;
  waechst: number;
  deckung: number;
  dampf: boolean;
}

const zufall = (a: number, b: number) => a + Math.random() * (b - a);
const grenze = (v: number) => Math.max(0, Math.min(1, v));
/** Wie weit `t` zwischen `a` und `b` ist, 0 bis 1. */
const anteil = (t: number, a: number, b: number) => grenze((t - a) / (b - a));
const federn = (v: number) => 1 + 2.7 * (v - 1) ** 3 + 1.7 * (v - 1) ** 2;

/** Lichtpunkt einmal vorzeichnen, das hält iPhones flüssig. */
function lichtpunkt(farbe: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const r = g?.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (!g || !r) return c;
  r.addColorStop(0, farbe);
  r.addColorStop(0.25, `${farbe}aa`);
  r.addColorStop(1, `${farbe}00`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return c;
}

/** Der Topf brodelt, der Deckel fliegt weg, Funken schießen heraus. Liefert das Zeichnen eines Bildes zur Zeit `t` in Sekunden. */
function topf(g: CanvasRenderingContext2D, w: number, h: number, wort: (q: number) => void) {
  const punkte = new Map([...FARBEN, DAMPF].map((f) => [f, lichtpunkt(f)]));
  let teile: Teil[] = [];
  let geknallt = false;
  const [cx, cy, knall] = [w / 2, h * 0.42, 1.05];

  const neu = (t: Partial<Teil> & Pick<Teil, "x" | "y" | "vx" | "vy" | "s" | "farbe" | "dauer">) =>
    teile.push({ alter: 0, fall: 0, bremse: 0, waechst: 0, deckung: 1, dampf: false, ...t });
  const punkt = (farbe: string, x: number, y: number, s: number, a: number) => {
    const bild = punkte.get(farbe);
    g.globalAlpha = grenze(a);
    if (bild) g.drawImage(bild, x - s / 2, y - s / 2, s, s);
  };

  const teileZeichnen = (dt: number) => {
    g.globalCompositeOperation = "lighter";
    g.lineCap = "round";
    teile = teile.filter((p) => (p.alter += dt) < p.dauer);
    for (const p of teile) {
      const k = Math.exp(-p.bremse * dt);
      p.vx *= k;
      p.vy = (p.vy + p.fall * dt) * k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.s += p.waechst * dt;
      const q = p.alter / p.dauer;
      const a = p.deckung * (p.dampf ? Math.sin(q * Math.PI) : 1 - q * q);
      if (!p.dampf) {
        g.globalAlpha = a;
        g.strokeStyle = p.farbe;
        g.lineWidth = p.s / 7;
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
        g.stroke();
      }
      punkt(p.farbe, p.x, p.y, p.s, a);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
  };

  const verlauf = g.createLinearGradient(-90, -60, 90, 80);
  FARBEN.slice(0, 3).forEach((f, i) => verlauf.addColorStop(i / 2, f));
  const neon = (pfad: () => void) => {
    Object.assign(g, { strokeStyle: verlauf, fillStyle: "#1B0B30", lineWidth: 7, lineCap: "round", lineJoin: "round", shadowColor: "#FF7A45", shadowBlur: 26 });
    g.beginPath();
    pfad();
    g.fill();
    g.stroke();
    g.shadowBlur = 0;
  };
  const topfZeichnen = (y: number, sx: number, sy: number, deckel: { x: number; y: number; r: number } | null) => {
    const m = Math.min(1.15, w / 330);
    g.save();
    g.translate(cx, y);
    g.scale(m * sx, m * sy);
    neon(() => {
      g.moveTo(-82, 2);
      g.lineTo(-108, 2);
      g.moveTo(82, 2);
      g.lineTo(108, 2);
    });
    neon(() => {
      g.moveTo(-82, -22);
      g.lineTo(-82, 42);
      g.quadraticCurveTo(-82, 72, -52, 72);
      g.lineTo(52, 72);
      g.quadraticCurveTo(82, 72, 82, 42);
      g.lineTo(82, -22);
      g.closePath();
    });
    if (deckel) {
      g.translate(deckel.x, deckel.y - 30);
      g.rotate(deckel.r);
      neon(() => {
        g.moveTo(-90, 0);
        g.quadraticCurveTo(-76, -44, 0, -46);
        g.quadraticCurveTo(76, -44, 90, 0);
        g.closePath();
      });
      neon(() => g.arc(0, -56, 9, 0, Math.PI * 2));
    }
    g.restore();
  };

  return (t: number, dt: number) => {
    const auf = t >= knall;
    const flug = anteil(t, knall, knall + 1.2);
    if (t > 0.35 && !auf && Math.random() < 0.8)
      neu({ x: cx + zufall(-80, 80), y: cy - 45, vx: zufall(-20, 20), vy: zufall(-160, -60), s: 30, waechst: 60, farbe: DAMPF, dauer: 0.7, deckung: 0.35, dampf: true });
    if (auf && !geknallt) {
      geknallt = true;
      for (let i = 0; i < 130; i++) {
        const [a, v] = [zufall(0, Math.PI * 2), zufall(0.15, 1) * 620];
        neu({ x: cx, y: cy - 40, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 420, fall: 620, bremse: 1.1, s: zufall(8, 26), farbe: FARBEN[i % 5], dauer: zufall(0.8, 1.9) });
      }
    }
    if (auf && t < knall + 0.55)
      for (let i = 0; i < 4; i++)
        neu({ x: cx + zufall(-55, 55), y: cy - 35, vx: zufall(-130, 130), vy: zufall(-900, -500), fall: 900, bremse: 0.6, s: zufall(10, 24), farbe: FARBEN[i], dauer: zufall(0.9, 1.6) });
    if (auf && t < 2.4 && Math.random() < 0.35)
      neu({ x: cx + zufall(-60, 60), y: cy - 40, vx: zufall(-30, 30), vy: zufall(-170, -90), s: 60, waechst: 90, farbe: DAMPF, dauer: 1.5, deckung: 0.09, dampf: true });

    g.globalCompositeOperation = "lighter";
    punkt("#FF7A45", cx, cy, 420 + Math.sin(t * 9) * 20, 0.25 + 0.35 * anteil(t, 0.3, knall) - 0.2 * flug);
    g.globalCompositeOperation = "source-over";

    const welle = anteil(t, knall, knall + 0.6);
    if (welle > 0 && welle < 1) {
      g.globalAlpha = 1 - welle;
      g.strokeStyle = "#FFD36B";
      g.lineWidth = 14 * (1 - welle) + 1;
      g.beginPath();
      g.arc(cx, cy - 30, (1 - (1 - welle) ** 3) * w * 0.9, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;

    const j = anteil(t, 0.35, knall) ** 2 * 7;
    const sy = auf ? 1 + 0.18 * Math.exp(-6 * (t - knall)) * Math.cos(22 * (t - knall)) : 1 - 0.13 * anteil(t, knall - 0.15, knall);
    const deckel = auf ? { x: flug * 150, y: -1500 * flug + 900 * flug * flug, r: flug * 9 } : { x: zufall(-j, j), y: -Math.abs(Math.sin(t * 34)) * j * 1.6, r: zufall(-j, j) * 0.012 };
    topfZeichnen(h + 140 + (cy - h - 140) * federn(anteil(t, 0, 0.45)), 2 - sy, sy, flug < 1 ? deckel : null);
    teileZeichnen(dt);
    if (auf) {
      g.globalAlpha = 0.5 * (1 - anteil(t, knall, knall + 0.22));
      g.fillStyle = "#FFF1C9";
      g.fillRect(0, 0, w, h);
      g.globalAlpha = 1;
    }
    wort(anteil(t, knall + 0.2, knall + 0.75));
  };
}

const DAUER = 3;
const EINBLENDEN = 200;

/** Zeigt „{titel} Gekocht“ mit dem Topf. `verdeckt` läuft, sobald die Seite darunter nicht mehr zu sehen ist. */
export function gekochtFeiern(titel: string, verdeckt: () => void): void {
  const ebene = document.createElement("div");
  ebene.className = "erfolg";
  const canvas = document.createElement("canvas");
  const text = document.createElement("div");
  text.setAttribute("role", "status");
  const name = document.createElement("b");
  name.textContent = titel;
  text.append(name, "Gekocht");
  ebene.append(canvas, text);
  document.body.append(ebene);

  let aus = false;
  const ende = () => {
    if (aus) return;
    aus = true;
    ebene.style.pointerEvents = "none";
    ebene.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" }).onfinish = () => ebene.remove();
  };
  ebene.animate([{ opacity: 0 }, { opacity: 1 }], { duration: EINBLENDEN });
  // Zeitgeber statt Animationsende: im Hintergrund hält der Browser Animationen an
  setTimeout(() => {
    verdeckt();
    ebene.onclick = ende;
  }, EINBLENDEN);

  const wort = (q: number) => {
    text.style.opacity = String(grenze(q * 3));
    text.style.transform = `scale(${0.5 + 0.5 * federn(q)})`;
  };
  const g = canvas.getContext("2d");
  if (!g || reducedMotion()) {
    wort(1);
    setTimeout(ende, 1500);
    return;
  }
  setTimeout(ende, DAUER * 1000);
  const [w, h, dichte] = [ebene.clientWidth, ebene.clientHeight, Math.min(2, window.devicePixelRatio || 1)];
  canvas.width = w * dichte;
  canvas.height = h * dichte;
  g.scale(dichte, dichte);
  const bild = topf(g, w, h, wort);
  const start = performance.now();
  let zuletzt = start;
  const weiter = (jetzt: number) => {
    if (!ebene.isConnected) return;
    g.clearRect(0, 0, w, h);
    bild(Math.max(0, jetzt - start) / 1000, Math.min(0.04, Math.max(0, jetzt - zuletzt) / 1000));
    zuletzt = jetzt;
    requestAnimationFrame(weiter);
  };
  requestAnimationFrame(weiter);
}
