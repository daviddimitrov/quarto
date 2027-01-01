import { expect, it } from "vitest";

import type { Goal } from "./api";
import { neuVolle } from "./ziele";

const ziel = (name: string, haben: number): Goal => ({ account: "quatschgeld", name, soll: 100, haben, missing: Math.max(0, 100 - haben) });

it("meldet ein Sparziel genau einmal, wenn es voll wird", () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  const namen = (...goals: Goal[]) => neuVolle(goals, storage).map((g) => g.name);
  expect(namen(ziel("Zelt", 100), ziel("Fahrrad", 90))).toEqual([]);
  expect(namen(ziel("Zelt", 100), ziel("Fahrrad", 100))).toEqual(["Fahrrad"]);
  expect(namen(ziel("Zelt", 100), ziel("Fahrrad", 100))).toEqual([]);
  // Wieder ausgegeben und neu erreicht zählt erneut
  expect(namen(ziel("Fahrrad", 20))).toEqual([]);
  expect(namen(ziel("Fahrrad", 120))).toEqual(["Fahrrad"]);
  data.set("quarto.sparziele.voll", "kaputt");
  expect(namen(ziel("Fahrrad", 120))).toEqual([]);
});
