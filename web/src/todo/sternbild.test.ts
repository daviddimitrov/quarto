import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { wochen, type Moment } from "./gluecksmomente";
import { Himmel, naechste, type Szene } from "./sternbild";

const W = 360;
const H = 440;
let texte: string[] = [];
let linienZahl = 0;

/** Merkt sich Texte und Linien, alles andere tut nichts. Ein Zeichen ist 7 px breit. */
const leinwand = () =>
  new Proxy({} as CanvasRenderingContext2D, {
    get: (ziel, name) => {
      if (name in ziel) return Reflect.get(ziel, name);
      if (name === "measureText") return (t: string) => ({ width: t.length * 7 });
      if (name === "fillText") return (t: string) => texte.push(t);
      if (name === "stroke") return () => linienZahl++;
      if (name === "createLinearGradient" || name === "createRadialGradient") return () => ({ addColorStop: vi.fn() });
      return vi.fn();
    },
  });

/** n Tage ab Montag, 4. Januar 2027; jeder siebte (Donnerstag) ist der schönste der Woche. */
const momente = (n: number): Moment[] =>
  Array.from({ length: n }, (_, i) => ({ datum: new Date(Date.UTC(2027, 0, 4 + i)).toISOString().slice(0, 10), text: `Moment ${i}`, stufe: i % 7 === 3 ? 1 : 0 }));
const bilder = (m: Moment[]) => wochen({ heute: m[m.length - 1].datum, start: "2026-12-26", momente: m, offen: false, wahl: null });

/** Zeichnet ein Bild und gibt die antippbaren Stellen zurück. */
function zeichne(szene: Szene, { t = 100, ort = 0, ruhig = false } = {}) {
  texte = [];
  linienZahl = 0;
  const himmel = new Himmel(leinwand(), "Sora", ruhig);
  himmel.zeichne(szene, W, H, t, ort, 0);
  return himmel.treffer;
}

describe("Sternenhimmel", () => {
  beforeEach(() => vi.stubGlobal("document", { createElement: () => ({ getContext: leinwand }) }));
  afterEach(() => vi.unstubAllGlobals());

  it("Woche: jeder Moment ist antippbar und liegt im Bild, nur der schönste ist beschriftet", () => {
    const [w] = bilder(momente(7));
    for (const t of [100, 103, 107]) {
      const treffer = zeichne({ modus: "woche", wochen: [w] }, { t });
      expect(treffer.map((x) => x.key)).toEqual(w.momente.map((m) => m.datum));
      for (const { x, y } of treffer) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(W);
        expect(y).toBeGreaterThan(40);
        expect(y).toBeLessThan(H);
      }
      expect(texte).toEqual(["Moment 3"]);
    }
  });

  it("Angetippter Stern bekommt seinen Text, bei wenigen Sternen haben alle einen", () => {
    const [w] = bilder(momente(7));
    zeichne({ modus: "woche", wochen: [w], auswahl: w.momente[0].datum });
    expect([...texte].sort()).toEqual(["Moment 0", "Moment 3"]);
    zeichne({ modus: "woche", wochen: bilder(momente(2)) });
    expect([...texte].sort()).toEqual(["Moment 0", "Moment 1"]);
    zeichne({ modus: "woche", wochen: [w], ohneText: true });
    expect(texte).toEqual([]);
  });

  it("Ein neuer Stern bekommt seine Linie erst, wenn er angekommen ist", () => {
    const wochenbild = bilder(momente(2));
    const szene: Szene = { modus: "woche", wochen: wochenbild, neu: wochenbild[0].momente[1].datum, ohneText: true };
    zeichne(szene, { t: 0.5 });
    expect(linienZahl).toBe(0);
    zeichne(szene, { t: 1.5 });
    const mitRing = linienZahl;
    zeichne(szene, { t: 5 });
    expect(linienZahl).toBeGreaterThan(0);
    // Der kurze Ring beim Ankommen ist danach weg
    expect(mitRing).toBe(linienZahl + 1);
  });

  it("Neben Text rückt das Sternbild nach rechts", () => {
    const [w] = bilder(momente(7));
    const xs = (mitte?: number) => zeichne({ modus: "woche", wochen: [w], ohneText: true, mitte }, { ruhig: true }).map((p) => p.x);
    expect(xs(0.6).map((x, i) => Math.round(x - xs()[i]))).toEqual(Array(7).fill(36));
  });

  it("Leere Woche und ruhige Anzeige gehen auch", () => {
    expect(zeichne({ modus: "woche", wochen: [{ sonntag: "2027-01-10", momente: [] }] }, { ruhig: true })).toEqual([]);
    expect(zeichne({ modus: "woche", wochen: [] })).toEqual([]);
  });

  it("Raster: bis zu zwölf Wochen nebeneinander im Bild, ohne dass sich die Tippflächen decken", () => {
    for (const n of [1, 4, 5, 12]) {
      const treffer = zeichne({ modus: "raster", wochen: bilder(momente(n * 7)) });
      expect(treffer).toHaveLength(n);
      treffer.forEach((a, i) => {
        expect(a.x).toBeGreaterThan(0);
        expect(a.x).toBeLessThan(W);
        expect(a.y).toBeLessThan(H);
        for (const b of treffer.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r - 0.01);
      });
      expect(texte).toHaveLength(n);
    }
  });

  it("Lange Texte werden gekürzt", () => {
    const m = momente(28);
    m[3].text = "Ein sehr langer Moment, der auf keinen Fall in eine Spalte passt";
    zeichne({ modus: "raster", wochen: bilder(m) });
    expect(texte[0]).toMatch(/^Ein sehr .*…$/);
    expect(texte[0].length * 7).toBeLessThan(W / 2);
  });

  it("Flug: die Woche an der Kamera liegt vorn und in der Mitte, ferne und vergangene fehlen", () => {
    const alle = bilder(momente(70));
    for (const ort of [0, 4, 9]) {
      const treffer = zeichne({ modus: "flug", wochen: alle }, { ort });
      expect(treffer[0].key).toBe(alle[ort].sonntag);
      expect(Math.abs(treffer[0].x - W / 2)).toBeLessThan(W / 4);
      expect(treffer.length).toBeLessThan(4);
    }
    expect([-0.3, 3.4, 3.6, 99].map((ort) => naechste(ort, 10))).toEqual([0, 3, 4, 9]);
  });
});
