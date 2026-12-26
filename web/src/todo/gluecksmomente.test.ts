import { describe, expect, it } from "vitest";

import { balls, glueckDone, glueckTasks, kandidatLabel, monthMoments, sunday, wahlTitel, weekDays, years, type Glueck } from "./gluecksmomente";

const g = (f: Partial<Glueck> = {}): Glueck => ({ heute: "2026-12-30", start: "2026-12-28", momente: [], offen: false, wahl: null, ...f });
const m = (datum: string, text = "x", stufe = 0) => ({ datum, text, stufe });

describe("Glücksmomente", () => {
  it("To-dos für Heute: Eintrag abends, Wahl sofort", () => {
    expect(glueckTasks(null)).toEqual([]);
    const tasks = glueckTasks(g({ offen: true, wahl: { stufe: 2, kandidaten: [] } }));
    expect(tasks.map((t) => [t.name, t.tageszeit])).toEqual([["Glücksmoment des Monats", undefined], ["Glücksmoment", "abends"]]);
  });

  it("Erledigt zeigt den heutigen Eintrag, „Heute nicht“ ohne Text", () => {
    expect(glueckDone(null)).toEqual([]);
    expect(glueckDone(g({ momente: [m("2026-12-29")] }))).toEqual([]);
    expect(glueckDone(g({ momente: [m("2026-12-30", "Kuss")] }))[0].name).toBe("Glücksmoment: Kuss");
    expect(glueckDone(g({ momente: [m("2026-12-30", "")] }))[0].name).toBe("Glücksmoment");
  });

  it("Eine Woche zählt zum Monat ihres Sonntags", () => {
    expect([sunday("2026-12-28"), sunday("2027-01-03")]).toEqual(["2027-01-03", "2027-01-03"]);
    const s = g({ momente: [m("2026-12-28"), m("2026-12-29", ""), m("2027-01-31"), m("2027-02-01")] });
    expect(monthMoments(s, "2027-01").map((x) => x.datum)).toEqual(["2026-12-28", "2027-01-31"]);
  });

  it("Laufende Woche ab dem Start bis heute", () => {
    expect(weekDays(g({ momente: [m("2026-12-29")] })).map((d) => [d.datum, !!d.moment])).toEqual([["2026-12-28", false], ["2026-12-29", true], ["2026-12-30", false]]);
    expect(weekDays(g({ heute: "2026-12-26" }))).toEqual([]);
  });

  it("Jahre fürs Regal, neuestes oben", () => {
    expect(years(g({ heute: "2026-12-28", momente: [m("2026-12-26")] }))).toEqual(["2027", "2026"]);
    expect(years(g({ heute: "2028-01-10", momente: [m("2027-05-01")] }))).toEqual(["2028", "2027"]);
  });

  it("Texte der Wahl", () => {
    expect(wahlTitel({ stufe: 1, kandidaten: ["2026-12-30"] })).toBe("28. Dez. bis 3. Jan.");
    expect(wahlTitel({ stufe: 2, kandidaten: ["2026-12-30"] })).toBe("Januar 2027");
    expect(wahlTitel({ stufe: 3, kandidaten: ["2026-12-30"] })).toBe("2027");
    expect([1, 2, 3].map((s) => kandidatLabel(s, "2026-12-30"))).toEqual(["Mi", "30. Dez.", "Januar"]);
  });

  it("Auch 35 Kugeln bleiben im Glas", () => {
    for (const [n, r] of [[35, 6.6], [7, 11.5]]) {
      const list = balls(Array(n).fill(1), r);
      expect(list).toHaveLength(n);
      for (const b of list) {
        expect(b.x - r).toBeGreaterThan(10);
        expect(b.x + r).toBeLessThan(90);
        expect(b.y - r).toBeGreaterThan(28);
      }
    }
  });
});
