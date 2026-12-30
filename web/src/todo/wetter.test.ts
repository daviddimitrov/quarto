import { afterEach, describe, expect, it, vi } from "vitest";

import { orteSuchen, wetterAm, zusammenfassen } from "./wetter";

type Anders = Record<number, { grad?: number; prozent?: number | null; code?: number }>;

/** 24 Stunden trocken und bewölkt bei 4 Grad, einzelne Stunden überschreibbar */
function tag(anders: Anders = {}) {
  const h = Array.from({ length: 24 }, (_, i) => ({ grad: 4, prozent: 0, code: 3, ...anders[i] }));
  return {
    time: h.map((_, i) => `2026-12-29T${String(i).padStart(2, "0")}:00`),
    temperature_2m: h.map((x) => x.grad),
    precipitation_probability: h.map((x) => x.prozent),
    weather_code: h.map((x) => x.code),
  };
}
const ab = (von: number, anzahl: number, wert: Anders[number]): Anders => Object.fromEntries(Array.from({ length: anzahl }, (_, i) => [von + i, wert]));
const arten = (anders: Anders) => {
  const w = zusammenfassen(tag(anders));
  return [w.art, ...w.teile.map((t) => t.art)];
};
const antwort = (daten: unknown, ok = true) => {
  const f = vi.fn<(url: string) => Promise<unknown>>(async () => ({ ok, status: ok ? 200 : 429, json: async () => daten }));
  vi.stubGlobal("fetch", f);
  return f;
};

afterEach(() => vi.unstubAllGlobals());

describe("Wetter", () => {
  it("zählt Nasses erst ab 50 %", () => {
    expect(arten({ 13: { prozent: 49, code: 61 }, 19: { prozent: 50, code: 61 } })).toEqual(["regen", "wolken", "wolken", "regen"]);
  });

  it("stellt Gewitter vor Schnee und Schnee vor Regen", () => {
    const regen = { prozent: 80, code: 61 };
    expect(arten({ 7: regen, 8: { prozent: 60, code: 73 }, 19: { prozent: 60, code: 95 } })).toEqual(["gewitter", "schnee", "wolken", "gewitter"]);
    expect(arten({ 7: regen, 13: { prozent: 60, code: 85 } })).toEqual(["schnee", "regen", "schnee", "wolken"]);
  });

  it("nimmt sonst, was am längsten bleibt", () => {
    expect(arten({ ...ab(6, 5, { code: 45 }), ...ab(12, 11, { code: 1 }) })).toEqual(["sonne", "nebel", "sonne", "sonne"]);
    expect(arten(ab(12, 4, { code: 2 }))).toEqual(["wolken", "wolken", "heiter", "wolken"]);
  });

  it("mittelt die Grade, nimmt die höchste Wahrscheinlichkeit und lässt die Nacht weg", () => {
    const w = zusammenfassen(tag({ 3: { prozent: 100, code: 61, grad: -30 }, ...ab(6, 6, { grad: -0.3 }), 12: { grad: 10, prozent: null }, 14: { prozent: 35 }, 23: { grad: 40 } }));
    expect(w.art).toBe("wolken");
    expect(w.teile).toEqual([
      { name: "Morgens", art: "wolken", grad: 0, prozent: 0 },
      { name: "Mittags", art: "wolken", grad: 5, prozent: 35 },
      { name: "Abends", art: "wolken", grad: 4, prozent: 0 },
    ]);
  });

  it("lässt Vergangenes weg, auch innerhalb der Tageszeit", () => {
    const s = tag({ 13: { prozent: 90, code: 61, grad: 20 } });
    expect(zusammenfassen(s, 14).teile).toEqual([
      { name: "Mittags", art: "wolken", grad: 4, prozent: 0 },
      { name: "Abends", art: "wolken", grad: 4, prozent: 0 },
    ]);
    expect(zusammenfassen(s, 22).teile.map((t) => t.name)).toEqual(["Abends"]);
    expect(zusammenfassen(s, 23).teile).toEqual([]);
  });

  it("fragt genau den Zieltag ab, ohne den Ortsnamen, und wirft bei Fehlern", async () => {
    const ort = { name: "Musterstadt", lat: 52.5, lon: 13.4 };
    const f = antwort({ hourly: tag() });
    expect((await wetterAm(ort, "2026-12-29")).art).toBe("wolken");
    expect(f.mock.calls[0][0]).toContain("start_date=2026-12-29&end_date=2026-12-29");
    expect(f.mock.calls[0][0]).not.toContain("Musterstadt");
    antwort({}, false);
    await expect(wetterAm(ort, "2026-12-29")).rejects.toThrow("429");
  });

  it("sucht Orte, deutsche zuerst und unterscheidbar", async () => {
    const o = { latitude: 1, longitude: 2 };
    const de = { ...o, country: "Deutschland", country_code: "DE" };
    antwort({
      results: [
        { ...o, name: "Neustadt", admin1: "Ontario", country: "Kanada", country_code: "CA" },
        { ...de, name: "Neustadt", admin1: "Niedersachsen", admin3: "Landkreis Diepholz" },
        { ...de, name: "Neustadt", admin1: "Niedersachsen", admin3: "Landkreis Wesermarsch" },
        { ...de, name: "Hamburg", admin1: "Hamburg", admin3: "Hamburg" },
      ],
    });
    expect((await orteSuchen("Neustadt")).map((t) => t.name)).toEqual([
      "Neustadt, Landkreis Diepholz, Niedersachsen",
      "Neustadt, Landkreis Wesermarsch, Niedersachsen",
      "Hamburg",
      "Neustadt, Ontario, Kanada",
    ]);
    antwort({});
    expect(await orteSuchen("xyz")).toEqual([]);
  });
});
