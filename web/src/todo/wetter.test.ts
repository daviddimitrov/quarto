import { afterEach, describe, expect, it, vi } from "vitest";

import { gradText, orteSuchen, wetterAm, zusammenfassen } from "./wetter";

/** 24 Stunden trocken und bewölkt bei 4 Grad, einzelne Stunden überschreibbar */
function tag(anders: Record<number, { grad?: number; prozent?: number | null; code?: number }> = {}) {
  const h = Array.from({ length: 24 }, (_, i) => ({ grad: 4, prozent: 0, code: 3, ...anders[i] }));
  return {
    time: h.map((_, i) => `2026-12-29T${String(i).padStart(2, "0")}:00`),
    temperature_2m: h.map((x) => x.grad),
    precipitation_probability: h.map((x) => x.prozent),
    weather_code: h.map((x) => x.code),
  };
}
const antwort = (daten: unknown, ok = true) => {
  const f = vi.fn(async (_url: string) => ({ ok, status: ok ? 200 : 429, json: async () => daten }));
  vi.stubGlobal("fetch", f);
  return f;
};

afterEach(() => vi.unstubAllGlobals());

describe("Wetter", () => {
  it("nennt die erste nasse Stunde, ab 50 %", () => {
    expect(zusammenfassen(tag({ 15: { prozent: 49, code: 61 }, 16: { prozent: 50, code: 61 }, 18: { prozent: 90, code: 65 } }))).toEqual({ icon: "bi-cloud-rain", min: 4, max: 4, text: "Regen ab 16 Uhr" });
    expect(zusammenfassen(tag({ 8: { prozent: 80, code: 73 } }))?.text).toBe("Schnee ab 8 Uhr");
  });

  it("stellt Gewitter vor früheren Regen", () => {
    expect(zusammenfassen(tag({ 8: { prozent: 80, code: 61 }, 18: { prozent: 60, code: 95 } }))?.text).toBe("Gewitter ab 18 Uhr");
  });

  it("lässt die Nacht weg und verträgt fehlende Wahrscheinlichkeiten", () => {
    const w = zusammenfassen(tag({ 3: { prozent: 100, code: 61, grad: -9 }, 6: { grad: 1.6 }, 12: { prozent: null, grad: 7.5 }, 23: { grad: -8 } }));
    expect(w).toEqual({ icon: "bi-clouds", min: 2, max: 8, text: "bewölkt" });
  });

  it("nimmt sonst den Himmel, der am längsten bleibt", () => {
    const sonne = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 8, { code: i % 2 }]));
    expect(zusammenfassen(tag(sonne))?.text).toBe("sonnig");
    const nebel = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 6, { code: 45 }]));
    expect(zusammenfassen(tag(nebel))?.text).toBe("neblig");
    const heiter = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 6, { code: 2 }]));
    expect(zusammenfassen(tag(heiter))?.text).toBe("leicht bewölkt");
  });

  it("schreibt die Spanne kurz", () => {
    expect(gradText({ icon: "", text: "", min: -2, max: 3 })).toBe("-2 bis 3°");
    expect(gradText({ icon: "", text: "", min: 3, max: 3 })).toBe("3°");
  });

  it("fragt genau den Zieltag ab und wirft bei Fehlern", async () => {
    const f = antwort({ hourly: tag() });
    expect((await wetterAm({ name: "X", lat: 52.5, lon: 13.4 }, "2026-12-29"))?.text).toBe("bewölkt");
    expect(f.mock.calls[0][0]).toContain("start_date=2026-12-29&end_date=2026-12-29");
    expect(f.mock.calls[0][0]).not.toContain("name");
    antwort({ hourly: { time: [], temperature_2m: [], precipitation_probability: [], weather_code: [] } });
    expect(await wetterAm({ name: "X", lat: 0, lon: 0 }, "2026-12-29")).toBeNull();
    antwort({}, false);
    await expect(wetterAm({ name: "X", lat: 0, lon: 0 }, "2026-12-29")).rejects.toThrow("429");
  });

  it("sucht Orte, deutsche zuerst und unterscheidbar", async () => {
    const o = { latitude: 1, longitude: 2 };
    antwort({
      results: [
        { ...o, name: "Neustadt", admin1: "Ontario", country: "Kanada", country_code: "CA" },
        { ...o, name: "Neustadt", admin1: "Thüringen", country: "Deutschland", country_code: "DE" },
        { ...o, name: "Berlin", admin1: "Berlin", country: "Deutschland", country_code: "DE" },
      ],
    });
    expect((await orteSuchen("Neustadt")).map((t) => t.name)).toEqual(["Neustadt, Thüringen", "Berlin", "Neustadt, Ontario, Kanada"]);
    antwort({});
    expect(await orteSuchen("xyz")).toEqual([]);
  });
});
