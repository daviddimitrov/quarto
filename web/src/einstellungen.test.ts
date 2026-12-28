import { describe, expect, it, vi } from "vitest";

import { schritt, SofortSpeicher, unterseite } from "./einstellungen";

describe("Einstellungen", () => {
  it("liest die Unterseite aus dem Hash", () => {
    expect(["#/todo/konto/zeit", "#/todo/konto", "#/finanzen", ""].map(unterseite)).toEqual(["zeit", "", "", ""]);
  });

  it("springt in Fünferschritten und bleibt in den Grenzen", () => {
    expect([schritt(15, 1, 1, 240), schritt(17, 1, 1, 240), schritt(17, -1, 1, 240), schritt(5, -1, 1, 240), schritt(1, 1, 1, 240), schritt(240, 1, 1, 240)]).toEqual([20, 20, 15, 1, 5, 240]);
    expect([schritt(3, 1, 0, 24, 1), schritt(3, -1, 0, 24, 1)]).toEqual([4, 2]);
  });

  it("speichert der Reihe nach und behält frühere Änderungen", async () => {
    const gesendet: object[] = [];
    let frei = () => {};
    const sichern = vi.fn(async (w: object) => {
      gesendet.push(w);
      if (gesendet.length === 1) await new Promise<void>((r) => (frei = r));
    });
    const s = new SofortSpeicher({ a: 1, b: 1 }, sichern, () => {});
    const erste = s.aendern({ a: 2 });
    const zweite = s.aendern({ b: 2 });
    await Promise.resolve();
    expect(gesendet).toEqual([{ a: 2, b: 1 }]);
    frei();
    await Promise.all([erste, zweite]);
    expect(gesendet[1]).toEqual({ a: 2, b: 2 });
  });

  it("zeigt nach einem Fehler wieder den gespeicherten Stand", async () => {
    let kaputt = false;
    const gezeigt: object[] = [];
    const s = new SofortSpeicher({ a: 1 }, async () => { if (kaputt) throw new Error("weg"); }, (w) => gezeigt.push(w));
    await s.aendern({ a: 2 });
    kaputt = true;
    await expect(s.aendern({ a: 3 })).rejects.toThrow("weg");
    expect(gezeigt.at(-1)).toEqual({ a: 2 });
    kaputt = false;
    await s.aendern({});
    expect(gezeigt.at(-1)).toEqual({ a: 2 });
  });
});
