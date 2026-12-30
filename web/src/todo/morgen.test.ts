import { describe, expect, it } from "vitest";

import { chosen, evergreenIds, groups, gruppiert, minutesOf, nochOffen, planDay, planDone, planFor, planTasks, planText, platzText, uhr, type Plan } from "./morgen";
import type { Task } from "./types";

// Montag, 28. Dezember 2026, 21 Uhr
const NOW = new Date(2026, 11, 28, 21).getTime();
const task = (id: string, p: Partial<Task> = {}): Task => ({ id, name: id, ...p });
const PLAN: Plan = {
  datum: "2026-12-29",
  geplant: false,
  budget: 30,
  drin: ["keller", "bad", "waesche", "outlook"],
  aufgaben: [
    task("keller", { longTerm: true, tageszeit: "abends" }),
    task("bad", { duration: 15 }),
    task("outlook", { kontext: "arbeit", duration: 20 }),
    task("kueche", { duration: 10 }),
    task("offen", { today: 1, duration: 5 }),
    task("mama", { longTerm: true, deadline: "2027-01-02" }),
    task("steuer", { longTerm: true, deadline: "2027-02-02" }),
    task("fotobuch", { longTerm: true }),
  ],
  evergreens: [task("waesche", { evergreen: true }), task("muell", { evergreen: true })],
};
const ids = (list: Task[]) => list.map((t) => t.id);

describe("Morgen planen", () => {
  it("sagt, wie viel Zeit noch frei ist", () => {
    expect([platzText(25, 30), platzText(30, 30), platzText(45, 30)]).toEqual(["noch 5 min Platz", "Zeit ist voll", "15 min drüber"]);
    expect([uhr("09:05"), uhr("00:00"), uhr("18:30")]).toEqual(["9:05", "0:00", "18:30"]);
  });

  it("gruppiert Gewähltes nach Tageszeit und Arbeit, ohne leere Gruppen", () => {
    const gruppen = gruppiert(chosen(PLAN, PLAN.drin)).map(([titel, g]) => [titel, ids(g).sort()]);
    expect(gruppen).toEqual([["Arbeit", ["outlook"]], ["Tagsüber", ["bad", "waesche"]], ["Abends", ["keller"]]]);
  });

  it("gilt nur für den nächsten Tag, bis 2 Uhr nachts", () => {
    expect(planFor(PLAN, NOW)).toBe(PLAN);
    expect(planFor(PLAN, new Date(2026, 11, 29, 1).getTime())).toBe(PLAN);
    expect(planFor(PLAN, new Date(2026, 11, 29, 2).getTime())).toBeNull();
    expect(planFor(null, NOW)).toBeNull();
  });

  it("ist ein Abend-To-do, bis geplant ist", () => {
    expect(planTasks(PLAN)[0].tageszeit).toBe("abends");
    expect(planDone(PLAN)).toEqual([]);
    expect(planTasks({ ...PLAN, geplant: true })).toEqual([]);
    expect(planDone({ ...PLAN, geplant: true })).toHaveLength(1);
    expect(planTasks(null)).toEqual([]);
  });

  it("zeigt Gewähltes wie in Heute sortiert, Evergreens am Ende, Minuten ohne Arbeit", () => {
    const list = chosen(PLAN, PLAN.drin);
    expect(ids(list)).toEqual(["outlook", "bad", "keller", "waesche"]);
    expect(minutesOf(list)).toBe(15);
    expect(planText(list)).toBe("4 To-dos · 15 min");
    expect(planText([task("x")])).toBe("1 To-do");
    expect(planDay(PLAN)).toBe("Dienstag");
  });

  it("zeigt Kopien von Evergreens nur beim Evergreen", () => {
    const plan = { ...PLAN, aufgaben: [...PLAN.aufgaben, task("kopie", { name: "waesche", spontan: true, today: 1 })] };
    expect(evergreenIds(plan, plan.evergreens[0])).toEqual(["kopie", "waesche"]);
    expect(evergreenIds(plan, plan.evergreens[1])).toEqual(["muell"]);
    expect(Object.values(groups(plan, [], NOW)).flatMap(ids)).not.toContain("kopie");
  });

  it("steckt jede nicht gewählte Aufgabe in genau eine Gruppe", () => {
    const g = groups(PLAN, PLAN.drin, NOW);
    expect(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, ids(v)]))).toEqual({
      heute: ["offen"],
      woche: ["mama"],
      ohneDatum: ["fotobuch"],
      irgendwann: ["steuer"],
      serien: ["kueche"],
    });
  });
});

describe("nochOffen", () => {
  const termin = (name: string, von: string | null, bis: string | null) => ({ name, wer: null, von, bis });
  const TERMINE = [termin("Geburtstag", null, null), termin("Kita", "08:00", "09:00"), termin("Arzt", "11:30", "12:15"), termin("Party", "20:00", "01:00")];
  const namen = (...zeit: [number, number, number, number?]) => nochOffen(TERMINE, new Date(2026, ...zeit).getTime()).map((t) => t.name);

  it("zeigt nur Laufendes und Kommendes, auch über Mitternacht", () => {
    expect(namen(11, 28, 7)).toEqual(["Geburtstag", "Kita", "Arzt", "Party"]);
    expect(namen(11, 28, 12)).toEqual(["Geburtstag", "Arzt", "Party"]);
    expect(namen(11, 28, 12, 15)).toEqual(["Geburtstag", "Party"]);
    expect(namen(11, 29, 0, 30)).toEqual(["Geburtstag", "Party"]);
    expect(namen(11, 29, 1, 30)).toEqual(["Geburtstag"]);
  });
});
