import { describe, expect, it } from "vitest";

import { komboDauer, komboWeiter } from "./kombo";
import type { Task } from "./types";

const offen = (...dauern: (number | null)[]): Task[] => dauern.map((duration, i) => ({ id: String(i), name: "x", duration }));
const MIN = 60_000;

describe("komboDauer", () => {
  it("nimmt den Durchschnitt der offenen To-dos", () => {
    expect(komboDauer(offen(5, 15))).toBe(10 * MIN);
  });
  it("bleibt zwischen 5 und 15 Minuten", () => {
    expect(komboDauer(offen(1, 2))).toBe(5 * MIN);
    expect(komboDauer(offen(20, 40))).toBe(15 * MIN);
  });
  it("lässt To-dos ohne Dauer aus", () => {
    expect(komboDauer(offen(12, null))).toBe(12 * MIN);
    expect(komboDauer(offen(null))).toBe(5 * MIN);
  });
});

describe("komboWeiter", () => {
  it("steigt in der Zeit und startet den Countdown neu", () => {
    const eins = komboWeiter(null, offen(10), 0);
    expect(eins).toEqual({ stufe: 1, start: 0, ende: 10 * MIN });
    expect(komboWeiter(eins, offen(10), 9 * MIN)).toEqual({ stufe: 2, start: 9 * MIN, ende: 19 * MIN });
  });
  it("fängt nach Ablauf wieder bei 1 an", () => {
    expect(komboWeiter({ stufe: 4, start: 0, ende: 10 * MIN }, offen(10), 10 * MIN).stufe).toBe(1);
  });
  it("zählt das letzte To-do noch, startet aber keinen Countdown", () => {
    expect(komboWeiter({ stufe: 1, start: 0, ende: 10 * MIN }, [], MIN)).toEqual({ stufe: 2, start: MIN, ende: MIN });
  });
});
