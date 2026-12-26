/** Sternbilder der Glücksmomente: Form und Linien je Woche, gezeichnet auf ein Canvas als Flug durchs All. */

import { FARBEN, hash, stern, type Moment, type Woche } from "./gluecksmomente";

const TAU = Math.PI * 2;
const { sin, cos, min, max, hypot, floor, round } = Math;
const clamp = (x: number) => max(0, min(1, x));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

/** Fester Zufall: gleicher Start, gleiche Folge. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Punkt = { x: number; y: number; z: number };
type Sternpunkt = Punkt & { m: Moment; tag: number; ton: number; groesse: number };
const plaetze = new Map<string, Punkt[]>();

/** Sieben Plätze je Woche, Montag bis Sonntag. Sie hängen nur an der Woche, damit beim Eintragen kein Stern springt. */
export function platz(sonntag: string): Punkt[] {
  let p = plaetze.get(sonntag);
  if (p) return p;
  p = [];
  const r = random(hash(sonntag));
  for (let versuch = 0; p.length < 7; versuch++) {
    const a = r() * TAU;
    const d = Math.sqrt(r());
    const q = { x: cos(a) * d, y: sin(a) * d, z: (r() * 2 - 1) * 0.7 };
    // Der Mindestabstand sinkt langsam, so findet sich immer ein Platz
    if (p.every((o) => hypot(o.x - q.x, o.y - q.y) > 0.5 - versuch * 0.0004)) p.push(q);
  }
  plaetze.set(sonntag, p);
  return p;
}

/** Kürzestes Netz über die vorhandenen Tage, dazu oft eine Linie, die zwei nahe Enden schließt. */
export function linien(p: Punkt[], tage: number[]): [number, number][] {
  const weit = (a: number, b: number) => hypot(p[a].x - p[b].x, p[a].y - p[b].y);
  const netz: [number, number][] = [];
  const drin = tage.slice(0, 1);
  while (drin.length < tage.length) {
    const paare = drin.flatMap((a) => tage.filter((b) => !drin.includes(b)).map((b): [number, number] => [a, b]));
    const kurz = paare.reduce((x, y) => (weit(...y) < weit(...x) ? y : x));
    netz.push(kurz);
    drin.push(kurz[1]);
  }
  const enden = tage.filter((t) => netz.filter((l) => l.includes(t)).length === 1);
  const zu = enden.flatMap((a) => enden.filter((b) => b > a).map((b): [number, number] => [a, b])).sort((x, y) => weit(...x) - weit(...y))[0];
  if (tage.length > 3 && zu && weit(...zu) < 1.15) netz.push(zu);
  return netz;
}

const GOLD = 42;
const LINIE = ["#8E7BFF", "#FF5FB4", "#FFB45C"];
const HELL = "#EEE6FF";
const GELB = "#FFE0A0";
const lichter = new Map<number, HTMLCanvasElement>();

function licht(ton: number): HTMLCanvasElement {
  let c = lichter.get(ton);
  if (c) return c;
  c = document.createElement("canvas");
  c.width = c.height = 96;
  lichter.set(ton, c);
  const x = c.getContext("2d");
  if (!x) return c;
  const g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.09, `hsl(${ton},100%,92%)`);
  g.addColorStop(0.2, `hsla(${ton},100%,72%,.6)`);
  g.addColorStop(0.5, `hsla(${ton},100%,60%,.13)`);
  g.addColorStop(1, `hsla(${ton},100%,50%,0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, 96, 96);
  return c;
}

const feld = (() => {
  const r = random(55);
  return Array.from({ length: 420 }, () => ({ x: (r() - 0.5) * 9, y: (r() - 0.5) * 13, z: r() * 16, ton: FARBEN[floor(r() * 7)], r: 0.5 + r() }));
})();

export type Szene = {
  /** woche: ein Sternbild groß. raster: mehrere nebeneinander. flug: hintereinander im Raum. */
  modus: "woche" | "raster" | "flug";
  wochen: Woche[];
  /** Datum, das golden leuchtet und beschriftet ist: der gewählte oder angetippte Moment. */
  auswahl?: string | null;
  /** Datum eines gerade gespeicherten Moments, sein Stern fliegt herein. */
  neu?: string;
  ohneText?: boolean;
  /** So viele Pixel von oben gehören dem Sternbild, darunter steht Text auf dem Himmel. */
  hoehe?: number;
};
export type Treffer = { x: number; y: number; r: number; key: string };
type Lage = { x: number; y: number; s: number; alpha: number; dreh: number; linie: number };

/** Abstand zwischen zwei Wochen im Raum und Abstand der Kamera zur aktuellen. */
const TIEFE = 2.6;
const DAVOR = 1.7;

export class Himmel {
  treffer: Treffer[] = [];
  private seit = 0;

  constructor(private c: CanvasRenderingContext2D, private font: string, private ruhig: boolean) {}

  /** Sterne und Linien bauen sich von vorn auf. */
  neustart(t: number) {
    this.seit = t;
  }

  /** ort: Woche, an der die Kamera im Flug gerade ist, auch zwischen zwei Wochen. */
  zeichne(sz: Szene, W: number, H: number, t: number, ort: number, dreh: number) {
    const { c } = this;
    this.treffer = [];
    const zeit = this.ruhig ? 0 : t;
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#04020F");
    g.addColorStop(0.55, "#0E0830");
    g.addColorStop(1, "#2A0D3D");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    this.sternenfeld(W, H, sz.modus === "flug" ? ort * TIEFE : zeit * 0.12);
    const alter = this.ruhig ? 9 : t - this.seit;
    if (sz.modus === "woche") this.woche(sz, W, H, zeit, alter, dreh);
    else if (sz.modus === "raster") this.raster(sz, W, H, zeit, alter);
    else this.flug(sz, W, H, zeit, ort);
  }

  private funkel(x: number, y: number, r: number, ton: number) {
    this.c.drawImage(licht(ton), x - r, y - r, 2 * r, 2 * r);
  }

  private sternenfeld(W: number, H: number, kamera: number) {
    const { c } = this;
    c.globalCompositeOperation = "lighter";
    // Im kleinen Bild auf der Karte reichen wenige Sterne
    for (const f of W < 150 ? feld.slice(0, 60) : feld) {
      const z = ((((f.z - kamera) % 16) + 16) % 16) + 0.25;
      const k = (W * 0.62) / z;
      const x = W / 2 + f.x * k;
      const y = H * 0.45 + f.y * k;
      if (x < -9 || x > W + 9 || y < -9 || y > H + 9) continue;
      c.globalAlpha = min(1, (16 - z) / 6);
      this.funkel(x, y, min(13, (f.r * 11) / z + 1.6), f.ton);
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
  }

  private woche(sz: Szene, W: number, H: number, zeit: number, alter: number, dreh: number) {
    const w = sz.wochen[0];
    if (!w) return;
    const { c } = this;
    const flug = sz.neu ? smooth(alter / 1.3) : 1;
    const hoch = sz.hoehe ?? H;
    const s = min(W * 0.36, hoch * (sz.ohneText ? 0.33 : 0.27));
    const y = hoch * (sz.ohneText ? 0.5 : 0.54);
    const lage = { x: W / 2, y, s, alpha: 1, dreh: 0.5 * sin(zeit * 0.45) + dreh, linie: sz.neu ? 1 : smooth((alter - 0.2) / 1.9) };
    const alle = this.punkte(w, lage);
    const fertig = { ...w, momente: w.momente.filter((m) => flug === 1 || m.datum !== sz.neu) };
    this.bild(fertig, lage, zeit, sz.auswahl);
    const ziel = alle.find((p) => p.m.datum === sz.neu);
    if (ziel && flug < 1) {
      c.globalCompositeOperation = "lighter";
      for (let j = 0; j < 10; j++) {
        const q = max(0, flug - j * 0.025);
        c.globalAlpha = 1 - j / 10;
        this.funkel(mix(W / 2, ziel.x, q) + sin(q * Math.PI) * 60, mix(H + 20, ziel.y, q), 21 - j * 1.6, ziel.ton);
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
    } else if (ziel && alter < 2.1) {
      const q = (alter - 1.3) / 0.8;
      c.beginPath();
      c.arc(ziel.x, ziel.y, 8 + q * 46, 0, TAU);
      c.strokeStyle = GELB;
      c.globalAlpha = 1 - q;
      c.lineWidth = 1.5;
      c.stroke();
      c.globalAlpha = 1;
    }
    for (const p of alle) this.treffer.push({ x: p.x, y: p.y, r: 36, key: p.m.datum });
    if (sz.ohneText) return;
    const belegt: { x: number; y: number }[] = [];
    const mitText = alle.filter(({ m }) => alle.length < 4 || m.stufe > 0 || m.datum === sz.auswahl).sort((a, b) => a.y - b.y);
    for (const p of mitText) {
      const { m } = p;
      const text = this.kurz(m.text, 600, 12.5, W * 0.6);
      const halb = c.measureText(text).width / 2 + 8;
      const x = max(halb, min(W - halb, p.x));
      let ty = p.y + 26;
      while (belegt.some((b) => Math.abs(b.y - ty) < 17 && Math.abs(b.x - x) < 140)) ty += 17;
      belegt.push({ x, y: ty });
      this.text(text, x, ty, 12.5, m.stufe > 0 || m.datum === sz.auswahl ? GELB : HELL);
    }
  }

  private raster(sz: Szene, W: number, H: number, zeit: number, alter: number) {
    const n = sz.wochen.length;
    const spalten = n < 2 ? 1 : n < 5 ? 2 : n < 7 ? 3 : 4;
    const zeilen = Math.ceil(n / spalten);
    const oben = sz.ohneText ? 0 : 84;
    const hoch = (H - oben - 8) / zeilen;
    const breit = W / spalten;
    const s = min(breit * 0.34, hoch * 0.32);
    sz.wochen.forEach((w, i) => {
      const reihe = floor(i / spalten);
      // Eine angebrochene letzte Reihe steht mittig
      const inReihe = min(spalten, n - reihe * spalten);
      const x = W / 2 + ((i % spalten) - (inReihe - 1) / 2) * breit;
      const y = oben + hoch * (reihe + 0.44);
      const auf = clamp(alter * 1.1 - i * 0.18);
      this.bild(w, { x, y, s, alpha: 1, dreh: 0.4 * sin(zeit * 0.45 + i), linie: smooth(auf) }, zeit, sz.auswahl);
      const text = w.momente.find((m) => m.stufe > 0)?.text;
      if (text && !sz.ohneText) this.text(this.kurz(text, 600, 12.5, breit - 14), x, y + s * 1.2 + 16, 12.5, GELB);
      this.treffer.push({ x, y, r: min(breit, hoch) / 2, key: w.sonntag });
    });
  }

  private flug(sz: Szene, W: number, H: number, zeit: number, ort: number) {
    const { c } = this;
    const kamera = ort * TIEFE - DAVOR;
    const von = max(0, floor(ort) - 1);
    for (let i = min(sz.wochen.length - 1, von + 6); i >= von; i--) {
      const z = i * TIEFE - kamera;
      if (z < 0.35 || z > 11) continue;
      const w = sz.wochen[i];
      const k = (W * 0.72) / z;
      const x = W / 2 + sin(i * 2.1) * 0.75 * k * 0.4;
      const y = H * 0.5 + cos(i * 1.37) * 0.7 * k * 0.2;
      const s = min(k * 0.62, (H * 0.27 * DAVOR) / z);
      this.bild(w, { x, y, s, alpha: clamp((z - 0.35) / 0.7) * clamp((11 - z) / 5) * mix(1, 0.3, clamp((z - DAVOR) / TIEFE)), dreh: 0.3 * sin(zeit * 0.4 + i), linie: 1 }, zeit);
      if (z > 0.8 && z < 4.2) this.treffer.unshift({ x, y, r: max(34, s), key: w.sonntag });
    }
    c.globalAlpha = 1;
  }

  private punkte(w: Woche, l: Lage): Sternpunkt[] {
    const p = platz(w.sonntag);
    return w.momente.map((m) => {
      const st = stern(m);
      const q = p[st.tag];
      const z = -q.x * sin(l.dreh) + q.z * cos(l.dreh);
      const f = 1 / (1 - z * 0.28);
      return { m, ...st, x: l.x + (q.x * cos(l.dreh) + q.z * sin(l.dreh)) * l.s * f, y: l.y + q.y * l.s * f, z: 0.6 + f * 0.45 };
    });
  }

  private bild(w: Woche, l: Lage, zeit: number, auswahl?: string | null) {
    const { c } = this;
    const punkte = this.punkte(w, l);
    const netz = linien(platz(w.sonntag), punkte.map((p) => p.tag));
    const gewaehlt = w.momente.some((m) => m.datum === auswahl);
    const gross = l.s > 70;
    const g = c.createLinearGradient(l.x - l.s, l.y - l.s, l.x + l.s, l.y + l.s);
    LINIE.forEach((f, i) => g.addColorStop(i / 2, f));
    c.strokeStyle = gewaehlt && !gross ? GELB : g;
    c.lineCap = "round";
    netz.forEach(([a, b], i) => {
      const weit = clamp(l.linie * netz.length - i);
      const p = punkte.find((x) => x.tag === a);
      const q = punkte.find((x) => x.tag === b);
      if (!weit || !p || !q) return;
      const luecke = min(0.1 * l.s, hypot(q.x - p.x, q.y - p.y) * 0.2) / (hypot(q.x - p.x, q.y - p.y) || 1);
      const bis = mix(luecke, 1 - luecke, weit);
      c.beginPath();
      c.moveTo(mix(p.x, q.x, luecke), mix(p.y, q.y, luecke));
      c.lineTo(mix(p.x, q.x, bis), mix(p.y, q.y, bis));
      for (const [dick, deck] of gross ? [[9, 0.13], [4, 0.3], [1.5, 1]] : [[3.5, 0.25], [1.1, 1]]) {
        c.globalAlpha = l.alpha * deck;
        c.lineWidth = dick;
        c.stroke();
      }
    });
    c.globalCompositeOperation = "lighter";
    for (const p of punkte) {
      const { m, ton, groesse } = p;
      const gold = m.stufe > 0 || m.datum === auswahl;
      const puls = 1 + 0.12 * sin(zeit * 2 + (groesse % 9));
      const r = (3 + min(l.s, 130) * 0.12 + (groesse % 5) * (gross ? 1.6 : 0.5)) * puls * (gold ? 1.75 : 1) * p.z;
      c.globalAlpha = l.alpha;
      this.funkel(p.x, p.y, r, gold ? GOLD : ton);
      if (!gold && !gross) continue;
      const lang = r * (gold ? 1.05 : 0.75);
      c.globalAlpha = l.alpha * 0.55;
      c.fillStyle = gold ? GELB : "#fff";
      c.beginPath();
      for (const [dx, dy] of [[lang, 0.9], [0.9, lang]]) {
        c.moveTo(p.x - dx, p.y);
        c.lineTo(p.x, p.y - dy);
        c.lineTo(p.x + dx, p.y);
        c.lineTo(p.x, p.y + dy);
      }
      c.fill();
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
  }

  /** Setzt die Schrift und kürzt auf die Breite. */
  private kurz(text: string, dick: number, px: number, breit: number): string {
    this.c.font = `${dick} ${px}px ${this.font}`;
    if (this.c.measureText(text).width <= breit) return text;
    let n = text.length;
    while (n > 1 && this.c.measureText(`${text.slice(0, n)}…`).width > breit) n--;
    return `${text.slice(0, n).trimEnd()}…`;
  }

  private text(text: string, x: number, y: number, px: number, farbe: string) {
    const { c } = this;
    c.font = `600 ${px}px ${this.font}`;
    c.textAlign = "center";
    c.shadowColor = "#05020F";
    c.shadowBlur = 6;
    c.fillStyle = farbe;
    c.fillText(text, x, y);
    c.shadowBlur = 0;
  }
}

/** Nächste Woche zur Kameraposition. */
export const naechste = (ort: number, anzahl: number) => max(0, min(anzahl - 1, round(ort)));
