import { describe, expect, it } from "vitest";

import { allesFertig, beginnen, bestwerte, gemacht, leseZahl, linie, satzFertig, satzOeffnen, seitAnfang, setzeWerte, tagText, uhr, verlaeufe, zuletzt, type FitnessData, type Uebung } from "./fitness";

const A: Uebung = { id: "a", name: "Beinpresse", einstellung: "Sitz 4", saetze: 2, wdh: 12, kg: 60 };
const B: Uebung = { id: "b", name: "Planke", einstellung: "", saetze: 1, wdh: 30, kg: 0 };

describe("Training", () => {
  const start = beginnen([A, B], new Date(2027, 0, 9, 8, 5));

  it("geht Satz für Satz durch und startet jedes Mal die Pause", () => {
    expect(start.start).toBe("2027-01-09T0805");
    let l = satzFertig(setzeWerte(start, { wdh: 11 }), 1000, 90);
    expect([l.aktuell, l.pauseBis, l.uebungen[0].fertig]).toEqual([0, 91_000, [{ kg: 60, wdh: 11 }]]);
    // Nächster Satz beginnt wieder beim Ziel
    expect(l.uebungen[0].wdh).toBe(12);
    l = satzFertig(l, 0, 90);
    expect(l.aktuell).toBe(1);
    l = satzFertig(l, 0, 90);
    // Nach dem allerletzten Satz keine Pause mehr
    expect([allesFertig(l), l.pauseBis]).toEqual([true, null]);
  });

  it("holt Übersprungenes nach und lässt Unberührtes weg", () => {
    const l = satzFertig({ ...start, aktuell: 1 }, 0, 90);
    expect(l.aktuell).toBe(0);
    expect(gemacht(l).map((u) => u.id)).toEqual(["b"]);
  });

  it("öffnet einen fertigen Satz mit seinen Werten", () => {
    const l = satzOeffnen(satzFertig(setzeWerte(start, { kg: 55, wdh: 9 }), 0, 90), 0);
    expect(l.uebungen[0]).toMatchObject({ kg: 55, wdh: 9, fertig: [] });
  });
});

describe("Verlauf", () => {
  const data: FitnessData = {
    uebungen: [A, B],
    trainings: [
      { start: "2027-01-16T1000", uebungen: [{ id: "a", name: "Beinpresse", saetze: [{ kg: 62.5, wdh: 10 }] }] },
      {
        start: "2027-01-09T1000",
        uebungen: [
          { id: "alt", name: "Rudern", saetze: [{ kg: 20, wdh: 12 }] },
          { id: "b", name: "Planke", saetze: [{ kg: 0, wdh: 30 }] },
          { id: "a", name: "Beinpresse", saetze: [{ kg: 50, wdh: 12 }, { kg: 60, wdh: 12 }] },
        ],
      },
    ],
  };

  it("je Übung nach Datum, Plan zuerst, ohne Gewicht zählen Wiederholungen", () => {
    expect(verlaeufe(data).map((v) => [v.name, v.einheit, v.punkte.map((p) => p.wert)])).toEqual([
      ["Beinpresse", "kg", [60, 62.5]],
      ["Planke", "Wdh.", [30]],
      ["Rudern", "kg", [20]],
    ]);
    expect(verlaeufe(data).map(seitAnfang)).toEqual(["+2,5 kg", "", ""]);
    expect(zuletzt(data, "a")).toEqual([{ kg: 62.5, wdh: 10 }]);
    expect(zuletzt(data, "neu")).toBeNull();
  });

  it("zählt Bestwerte erst ab dem zweiten Mal", () => {
    expect(bestwerte(data, "2027-01-09T1000")).toBe(0);
    expect(bestwerte(data, "2027-01-16T1000")).toBe(1);
  });

  it("Linie mit einem Punkt oder ohne Veränderung bleibt im Bild", () => {
    expect(linie([5], 100, 40, 6)).toEqual([[94, 20]]);
    expect(linie([5, 5], 100, 40, 6)).toEqual([[6, 20], [94, 20]]);
    expect(linie([1, 2], 100, 40, 6)).toEqual([[6, 34], [94, 6]]);
  });
});

it("Texte und Eingaben", () => {
  expect([uhr(90), uhr(5)]).toEqual(["1:30", "0:05"]);
  expect(["27,5", "30", "0", "", "-1", "1000", "x"].map(leseZahl)).toEqual([27.5, 30, 0, null, null, null, null]);
  expect(tagText("2027-03-02T1000", 2027)).toBe("2. März");
  expect(tagText("2026-12-30T1000", 2027)).toBe("30. Dez. 2026");
});
