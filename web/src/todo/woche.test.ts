import { describe, expect, it } from "vitest";

import { eveningPreview, isThisWeek, tomorrowTasks } from "./logic";
import type { Task } from "./types";

// Mittwoch, 9. Dezember 2026, 21 Uhr
const NOW = new Date(2026, 11, 9, 21).getTime();
const task = (p: Partial<Task>): Task => ({ id: p.name ?? "x", name: "x", ...p });

describe("Diese Woche", () => {
  it("nimmt von Hand Gezogenes und Termine bis in 7 Tagen, auch überfällige", () => {
    expect(isThisWeek(task({ woche: true }), NOW)).toBe(true);
    expect(isThisWeek(task({ deadline: "2026-12-16" }), NOW)).toBe(true);
    expect(isThisWeek(task({ deadline: "2026-12-01" }), NOW)).toBe(true);
    expect(isThisWeek(task({ spontan: true, dueDate: "2026-12-11" }), NOW)).toBe(true);
  });

  it("lässt Späteres und Termine ohne Datum in Irgendwann", () => {
    expect(isThisWeek(task({ deadline: "2026-12-17" }), NOW)).toBe(false);
    expect(isThisWeek(task({}), NOW)).toBe(false);
    // ein altes due_date ohne spontan zählt nicht (wie in sortLong)
    expect(isThisWeek(task({ dueDate: "2026-12-10" }), NOW)).toBe(false);
  });
});

describe("Morgen-Vorschau", () => {
  it("erscheint ab 20 Uhr bis zur Tagesgrenze um 2 Uhr", () => {
    expect(eveningPreview(new Date(2026, 11, 9, 19, 59))).toBe(false);
    expect(eveningPreview(new Date(2026, 11, 9, 20))).toBe(true);
    expect(eveningPreview(new Date(2026, 11, 10, 1, 30))).toBe(true);
    expect(eveningPreview(new Date(2026, 11, 10, 2))).toBe(false);
  });

  it("zeigt morgen Fälliges ohne Evergreens, Einmaliges ohne Termin und schon auf Heute Stehendes", () => {
    const all = [
      task({ name: "Bad", dueDate: "2026-12-10", duration: 15 }),
      task({ name: "Müll", dueDate: "2026-12-11" }),
      task({ name: "Vorlage", evergreen: true, dueDate: "2026-12-10" }),
      task({ name: "Schon heute", today: 1, dueDate: "2026-12-10" }),
    ];
    const long = [task({ name: "Steuer", longTerm: true, deadline: "2026-12-10" }), task({ name: "Irgendwann", longTerm: true })];
    expect(tomorrowTasks(all, long, NOW).map((t) => t.name)).toEqual(["Bad", "Steuer"]);
  });

  it("nimmt Arbeit nur, wenn morgen ein Werktag ist", () => {
    const work = (dueDate: string) => task({ name: "Outlook", kontext: "arbeit", dueDate });
    expect(tomorrowTasks([work("2026-12-10")], [], NOW)).toHaveLength(1);
    // Freitag 21 Uhr, morgen ist Samstag
    expect(tomorrowTasks([work("2026-12-12")], [], new Date(2026, 11, 11, 21).getTime())).toHaveLength(0);
  });

  it("zählt Aufgaben aus beiden Listen nur einmal", () => {
    const t = task({ name: "Doppelt", spontan: true, dueDate: "2026-12-10" });
    expect(tomorrowTasks([t], [t], NOW)).toHaveLength(1);
  });
});
