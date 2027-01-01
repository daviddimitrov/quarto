/** Zeichenbaukasten für die Erfolgs-Animationen: Licht, Funken, Neon-Linien, Münzen. */

export const TAU = Math.PI * 2;
export const zufall = (a: number, b: number) => a + Math.random() * (b - a);
export const grenze = (v: number) => Math.max(0, Math.min(1, v));
/** Wie weit `t` zwischen `a` und `b` ist, 0 bis 1. */
export const anteil = (t: number, a: number, b: number) => grenze((t - a) / (b - a));
export const mische = (a: number, b: number, q: number) => a + (b - a) * q;
export const bremsen = (v: number) => 1 - (1 - v) ** 3;
export const anziehen = (v: number) => v ** 3;
export const federn = (v: number) => 1 + 2.7 * (v - 1) ** 3 + 1.7 * (v - 1) ** 2;

const GOLD = "#FFD36B";
/** Fünf Farben je Bereich: drei aus dem Verlauf, ein Akzent, ein helles Weiß. */
export const FARBEN = {
  blau: ["#5B8CFF", "#7B6CF6", "#B37BFF", "#EC4FA8", "#E6E0FF"],
  gold: [GOLD, "#FFA84D", "#FF7A45", "#EC4FA8", "#FFF1C9"],
  pink: ["#FF8CCB", "#EC4FA8", "#B0308A", "#FFA84D", "#FFE3F3"],
  tuerkis: ["#6BF5E0", "#2EC4B6", "#1B8FA6", "#9D8CFF", "#E5FFFB"],
};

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
  form: "funke" | "punkt" | "dampf" | "herz" | "muenze";
}
type NeuesTeil = Pick<Teil, "x" | "y" | "vx" | "vy" | "s" | "farbe" | "dauer"> & Partial<Teil>;

/** Mehr Teile gleichzeitig bringen ein iPhone ins Stocken. */
const MAX_TEILE = 700;

/** Lichtpunkt einmal vorzeichnen statt jedes Mal einen Verlauf zu rechnen. */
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

export class Buehne {
  readonly cx: number;
  readonly cy: number;
  /** Maßstab, damit die Figuren auf schmale Handys passen. */
  readonly m: number;
  private teile: Teil[] = [];
  private readonly punkte = new Map<string, HTMLCanvasElement>();
  private readonly getan = new Set<string>();

  constructor(
    readonly g: CanvasRenderingContext2D,
    readonly w: number,
    readonly h: number,
    readonly farben: string[],
    /** Schrift einblenden, `q` von 0 bis 1, `oben` als Abstand von oben. */
    readonly wort: (q: number, oben: string) => void,
    /** Ebene über dem Canvas für echte Elemente. */
    readonly ebene: HTMLElement,
  ) {
    this.cx = w / 2;
    this.cy = h * 0.38;
    this.m = Math.min(1.15, w / 360);
  }

  /** Beim ersten Aufruf mit diesem Namen ausführen, danach nie wieder. */
  einmal(name: string, tun: () => void) {
    if (this.getan.has(name)) return;
    this.getan.add(name);
    tun();
  }

  punkt(farbe: string, x: number, y: number, s: number, deckung = 1) {
    const bild = this.punkte.get(farbe) ?? lichtpunkt(farbe);
    this.punkte.set(farbe, bild);
    this.g.globalAlpha = grenze(deckung);
    this.g.drawImage(bild, x - s / 2, y - s / 2, s, s);
    this.g.globalAlpha = 1;
  }

  /** Alles darin addiert sich wie Licht. */
  licht(zeichnen: () => void) {
    this.g.globalCompositeOperation = "lighter";
    zeichnen();
    this.g.globalCompositeOperation = "source-over";
    this.g.globalAlpha = 1;
  }

  schein(farbe: string, x: number, y: number, s: number, deckung: number) {
    this.licht(() => this.punkt(farbe, x, y, s, deckung));
  }

  /** Funkelnder Sternenhimmel. */
  sterne(t: number, deckung: number) {
    this.licht(() => {
      for (let i = 0; i < 60; i++) this.punkt(i % 4 ? "#E6E0FF" : this.farben[2], (((i * 173) % 997) / 997) * this.w, (((i * 311) % 991) / 991) * this.h * 0.8, 3 + (i % 5) * 2, deckung * (0.45 + 0.45 * Math.sin(t * 3 + i)));
    });
  }

  teil(t: NeuesTeil) {
    if (this.teile.length < MAX_TEILE) this.teile.push({ alter: 0, fall: 0, bremse: 0, waechst: 0, deckung: 1, form: "funke", ...t });
  }

  funken(x: number, y: number, anzahl: number, tempo: number, hoch: number, mehr: Partial<Teil> = {}) {
    for (let i = 0; i < anzahl; i++) {
      const [a, v] = [zufall(0, TAU), zufall(0.15, 1) * tempo];
      this.teil({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - hoch, fall: 560, bremse: 1.1, s: zufall(8, 26), farbe: this.farben[i % 5], dauer: zufall(0.8, 1.8), ...mehr });
    }
  }

  muenzen(x: number, y: number, anzahl: number, tempo: number, hoch: number) {
    for (let i = 0; i < anzahl; i++) {
      const [a, v] = [zufall(-0.9, 0.9) - Math.PI / 2, zufall(0.3, 1) * tempo];
      this.teil({ x: x + zufall(-20, 20), y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - hoch, fall: 1100, bremse: 0.3, s: zufall(16, 30), farbe: GOLD, dauer: zufall(1.3, 2), form: "muenze" });
    }
  }

  teileZeichnen(dt: number) {
    this.teile = this.teile.filter((p) => (p.alter += dt) < p.dauer);
    for (const p of this.teile) {
      const k = Math.exp(-p.bremse * dt);
      p.vx *= k;
      p.vy = (p.vy + p.fall * dt) * k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.s = Math.max(1, p.s + p.waechst * dt);
      if (p.form === "muenze") this.muenze(p);
      else this.licht(() => this.teilZeichnen(p));
    }
  }

  private teilZeichnen(p: Teil) {
    const { g } = this;
    const q = p.alter / p.dauer;
    const deckung = grenze(p.deckung * (p.form === "dampf" ? Math.sin(q * Math.PI) : 1 - q * q));
    if (p.form === "herz") {
      this.bei(p.x, p.y, p.s / 90, p.vx / 600, () => {
        g.globalAlpha = deckung;
        g.fillStyle = p.farbe;
        g.beginPath();
        this.herz();
        g.fill();
      });
      return;
    }
    if (p.form === "funke") {
      Object.assign(g, { globalAlpha: deckung, strokeStyle: p.farbe, lineWidth: p.s / 7, lineCap: "round" });
      g.beginPath();
      this.linie(p.x, p.y, p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      g.stroke();
    }
    this.punkt(p.farbe, p.x, p.y, p.s, deckung);
  }

  private muenze(p: Teil) {
    const { g } = this;
    const kreis = (r: number, farbe: string) => {
      g.fillStyle = farbe;
      g.beginPath();
      g.arc(0, 0, r, 0, TAU);
      g.fill();
    };
    this.bei(p.x, p.y, p.s / 20, 0, () => {
      g.globalAlpha = 1 - (p.alter / p.dauer) ** 6;
      g.scale(Math.abs(Math.cos(p.alter * (5 + (p.s % 7)))) * 0.9 + 0.1, 1);
      kreis(10, GOLD);
      kreis(7.5, "#E0892F");
      this.schrift("€", 10, "#FFF1C9");
    });
  }

  /** Druckwelle, `q` von 0 bis 1. */
  welle(x: number, y: number, q: number, groesse: number, farbe = this.farben[0]) {
    if (q <= 0 || q >= 1) return;
    const { g } = this;
    Object.assign(g, { globalAlpha: 1 - q, strokeStyle: farbe, lineWidth: 14 * (1 - q) + 1 });
    g.beginPath();
    g.arc(x, y, bremsen(q) * groesse, 0, TAU);
    g.stroke();
    g.globalAlpha = 1;
  }

  /** Der ganze Bildschirm leuchtet ab `start` kurz auf. */
  aufleuchten(t: number, start: number, dauer = 0.25, staerke = 0.6, farbe = this.farben[4]) {
    if (t < start) return;
    const { g } = this;
    g.globalAlpha = staerke * (1 - anteil(t, start, start + dauer));
    g.fillStyle = farbe;
    g.fillRect(-20, -20, this.w + 40, this.h + 40);
    g.globalAlpha = 1;
  }

  beben(t: number, start: number, staerke: number) {
    if (t < start) return;
    const s = staerke * Math.exp(-7 * (t - start));
    this.g.translate(zufall(-s, s), zufall(-s, s));
  }

  bei(x: number, y: number, groesse: number, drehung: number, zeichnen: () => void) {
    const { g } = this;
    g.save();
    g.translate(x, y);
    g.rotate(drehung);
    g.scale(groesse || 0.001, groesse || 0.001);
    zeichnen();
    g.restore();
  }

  verlauf(): CanvasGradient {
    const v = this.g.createLinearGradient(-100, -70, 100, 70);
    [0, 0.5, 1].forEach((stelle, i) => v.addColorStop(stelle, this.farben[i]));
    return v;
  }

  /** Leuchtende Linie, gefüllt mit der Kartenfarbe oder `fuellung` (null = leer). */
  neon(pfad: () => void, { breite = 7, glanz = 24, farbe, fuellung = "#1B0B30" }: { breite?: number; glanz?: number; farbe?: string; fuellung?: string | CanvasGradient | null } = {}) {
    const { g } = this;
    g.save();
    Object.assign(g, { strokeStyle: farbe ?? this.verlauf(), lineWidth: breite, lineCap: "round", lineJoin: "round", shadowColor: farbe ?? this.farben[1], shadowBlur: glanz });
    g.beginPath();
    pfad();
    if (fuellung) {
      g.fillStyle = fuellung;
      g.fill();
    }
    g.stroke();
    g.restore();
  }

  linie(x: number, y: number, ...weiter: number[]) {
    this.g.moveTo(x, y);
    for (let i = 0; i < weiter.length; i += 2) this.g.lineTo(weiter[i], weiter[i + 1]);
  }

  kreis(x: number, y: number, r: number) {
    this.g.moveTo(x + r, y);
    this.g.arc(x, y, r, 0, TAU);
  }

  herz() {
    const { g } = this;
    g.moveTo(0, 34);
    g.bezierCurveTo(-70, -12, -44, -62, 0, -30);
    g.bezierCurveTo(44, -62, 70, -12, 0, 34);
    g.closePath();
  }

  /** Häkchen, das sich mit `q` von 0 bis 1 selbst schreibt. */
  haken(q: number) {
    const [a, b] = [anteil(q, 0, 0.35), anteil(q, 0.35, 1)];
    this.linie(-46, 2, mische(-46, -14, a), mische(2, 34, a));
    if (b) this.g.lineTo(mische(-14, 50, b), mische(34, -38, b));
  }

  schrift(text: string, groesse: number, farbe: string | CanvasGradient) {
    Object.assign(this.g, { font: `800 ${groesse}px "Sora Variable", sans-serif`, textAlign: "center", textBaseline: "middle", fillStyle: farbe });
    this.g.fillText(text, 0, groesse / 20);
  }
}
