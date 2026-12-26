import { describe, expect, it } from "vitest";

import { glueckDone, glueckTasks, kandidatLabel, stern, sunday, wahlTitel, weekDays, wochen, type Glueck } from "./gluecksmomente";
import { linien, platz } from "./sternbild";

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
    expect(wochen(s).map((w) => [w.sonntag, w.momente.length])).toEqual([["2027-01-03", 1], ["2027-01-31", 1], ["2027-02-07", 1]]);
  });

  it("Laufende Woche ab dem Start bis heute", () => {
    expect(weekDays(g({ momente: [m("2026-12-29")] })).map((d) => [d.datum, !!d.moment])).toEqual([["2026-12-28", false], ["2026-12-29", true], ["2026-12-30", false]]);
    expect(weekDays(g({ heute: "2026-12-26" }))).toEqual([]);
  });

  it("Die laufende Woche ist auch ohne Moment da", () => {
    expect(wochen(g())).toEqual([{ sonntag: "2027-01-03", momente: [] }]);
  });

  it("Texte der Wahl", () => {
    expect(wahlTitel({ stufe: 1, kandidaten: ["2026-12-30"] })).toBe("28. Dez. bis 3. Jan.");
    expect(wahlTitel({ stufe: 2, kandidaten: ["2026-12-30"] })).toBe("Januar 2027");
    expect(wahlTitel({ stufe: 3, kandidaten: ["2026-12-30"] })).toBe("2027");
    expect([1, 2, 3].map((s) => kandidatLabel(s, "2026-12-30"))).toEqual(["Mi", "30. Dez.", "Januar"]);
  });

  it("Jede Woche hat eine eigene feste Form, kein Stern liegt auf einem anderen", () => {
    const formen = new Set<string>();
    for (let i = 0; i < 52; i++) {
      const so = sunday(new Date(Date.UTC(2027, 0, 3 + i * 7)).toISOString().slice(0, 10));
      const p = platz(so);
      expect(p).toHaveLength(7);
      for (const [j, a] of p.entries()) for (const b of p.slice(j + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.3);
      formen.add(JSON.stringify(p));
    }
    expect(formen.size).toBe(52);
  });

  it("Linien verbinden alle eingetragenen Tage, auch bei Lücken", () => {
    const p = platz("2027-01-03");
    expect(linien(p, [])).toEqual([]);
    expect(linien(p, [5])).toEqual([]);
    const netz = linien(p, [0, 2, 5, 6]);
    const drin = new Set([0]);
    for (let i = 0; i < 4; i++) for (const [a, b] of netz) if (drin.has(a) || drin.has(b)) drin.add(a).add(b);
    expect([...drin].sort()).toEqual([0, 2, 5, 6]);
  });

  it("Montag ist der erste Platz, Sonntag der letzte", () => {
    expect([stern(m("2026-12-28")).tag, stern(m("2027-01-03")).tag]).toEqual([0, 6]);
  });
});
