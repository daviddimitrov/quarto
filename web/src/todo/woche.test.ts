import { describe, expect, it } from "vitest";

import { gehoertAufHeute, isThisWeek } from "./logic";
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

describe("Gehört auf Heute", () => {
  const samstag = new Date(2026, 11, 12, 12).getTime();
  it("nimmt Termine heute und früher, Arbeit nur werktags", () => {
    expect(gehoertAufHeute({ deadline: "2026-12-09" }, NOW)).toBe(true);
    expect(gehoertAufHeute({ deadline: "2026-12-01" }, NOW)).toBe(true);
    expect(gehoertAufHeute({ deadline: "2026-12-10" }, NOW)).toBe(false);
    expect(gehoertAufHeute({ deadline: null }, NOW)).toBe(false);
    expect(gehoertAufHeute({ deadline: "2026-12-09", kontext: "arbeit" }, NOW)).toBe(true);
    expect(gehoertAufHeute({ deadline: "2026-12-12", kontext: "arbeit" }, samstag)).toBe(false);
    expect(gehoertAufHeute({ deadline: "2026-12-12" }, samstag)).toBe(true);
  });
});
