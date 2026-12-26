import { describe, expect, it } from "vitest";

import { parseDeadline } from "./dates";
import { altsText, aufbruchNext, evergreenChips, linesToSubtasks, menuItems, neighborOrdnung, parseQuick, sortLong, splitKontext, todayMeta } from "./logic";

// Donnerstag, 3. Dezember 2026, 10 Uhr Ortszeit
const NOW = new Date(2026, 11, 3, 10).getTime();

describe("Schnelleingabe", () => {
  it("reads deadlines after the last „bis“", () => {
    expect(parseDeadline("Steuer bis heute", NOW)).toEqual({ name: "Steuer", deadline: "2026-12-03" });
    expect(parseDeadline("Steuer bis morgen", NOW).deadline).toBe("2026-12-04");
    expect(parseDeadline("Steuer bis übermorgen", NOW).deadline).toBe("2026-12-05");
    expect(parseDeadline("Diagramm bis fr", NOW).deadline).toBe("2026-12-04");
    expect(parseDeadline("Diagramm bis donnerstag", NOW).deadline).toBe("2026-12-03");
    expect(parseDeadline("Bis bald bis 24.12.", NOW)).toEqual({ name: "Bis bald", deadline: "2026-12-24" });
    expect(parseDeadline("Steuer bis 31.7.", NOW).deadline).toBe("2027-07-31");
    expect(parseDeadline("Steuer bis 3.12.27", NOW).deadline).toBe("2027-12-03");
    expect(parseDeadline("Steuer bis 3.12.2028", NOW).deadline).toBe("2028-12-03");
    expect(parseDeadline("Steuer bis irgendwann", NOW)).toEqual({ name: "Steuer bis irgendwann", deadline: null });
    expect(parseDeadline("Steuer bis 1.2.3", NOW).deadline).toBeNull();
    expect(parseDeadline("bis morgen", NOW).deadline).toBeNull();
    expect(parseDeadline("Steuer", NOW).deadline).toBeNull();
  });

  it("knows work by its prefix", () => {
    expect(splitKontext("a: Folien")).toEqual({ kontext: "arbeit", text: "Folien" });
    expect(splitKontext("Arbeit: Folien")).toEqual({ kontext: "arbeit", text: "Folien" });
    expect(splitKontext("arbeit")).toEqual({ kontext: "arbeit", text: "" });
    expect(splitKontext("Arbeitszimmer aufräumen")).toEqual({ kontext: "privat", text: "Arbeitszimmer aufräumen" });
  });

  it("splits several entries by comma", () => {
    expect(parseQuick("Keller, a: Folien bis fr, , Arbeit", NOW)).toEqual([
      { kontext: "privat", name: "Keller", deadline: null },
      { kontext: "arbeit", name: "Folien", deadline: "2026-12-04" },
    ]);
  });
});

describe("Hilfen", () => {
  it("places dragged tasks between neighbours", () => {
    expect(neighborOrdnung(null, null)).toBe(1000);
    expect(neighborOrdnung(undefined, 500)).toBe(-500);
    expect(neighborOrdnung(500, null)).toBe(1500);
    expect(neighborOrdnung(1000, 2000)).toBe(1500);
  });

  it("marks evergreens already on today", () => {
    const chips = evergreenChips(
      [{ id: "2", name: "Zahnseide" }, { id: "1", name: "Einkaufen" }],
      [{ id: "t", name: " einkaufen " }],
    );
    expect(chips.map((c) => [c.task.name, c.used])).toEqual([
      ["Einkaufen", true],
      ["Zahnseide", false],
    ]);
  });

  it("offers the menu of each list", () => {
    expect(menuItems("today").map((m) => m[0])).toEqual(["not-today", "tomorrow", "next-week", "yesterday", "details"]);
    expect(menuItems("long").map((m) => m[0])).toEqual(["to-today", "deadline", "details", "delete"]);
    expect(menuItems("all").map((m) => m[0])).toEqual(["to-today", "edit", "tomorrow", "next-week", "delete"]);
    expect(menuItems("all", true)[0]).toEqual(["not-today", "Nicht heute", "bi-x-lg"]);
    expect(menuItems("all", false, true).map((m) => m[0])).toEqual(["to-today", "edit", "tomorrow", "next-week", "inaktiv", "delete"]);
    expect(menuItems("inaktiv").map((m) => m[0])).toEqual(["aktiv", "edit", "delete"]);
    expect(menuItems("evergreen").map((m) => m[0])).toEqual(["ev-today", "edit", "delete"]);
  });

  it("keeps ticks of unchanged subtasks", () => {
    const old = [{ id: "a", name: "Spiegel", done: true }];
    expect(linesToSubtasks("Spiegel\n\n Wanne ", old, () => "n")).toEqual([
      { id: "a", name: "Spiegel", done: true },
      { id: "n", name: "Wanne", done: false },
    ]);
    expect(linesToSubtasks("x")[0].id).toMatch(/^[0-9a-f]{8}$/);
  });

  it("shows the next step of today's departure plan", () => {
    const plan = { date: "2026-12-03", arrival: "09:00", steps: [{ name: "Aufstehen", start: "07:00" }, { name: "Bahn", start: "08:20" }] };
    expect(aufbruchNext(null, "2026-12-03", 0)).toBeNull();
    expect(aufbruchNext(plan, "2026-12-04", 0)).toBeNull();
    expect(aufbruchNext(plan, "2026-12-03", 7 * 60 + 30)).toEqual({ next: plan.steps[1], after: { name: "Ankunft", start: "09:00" } });
    expect(aufbruchNext(plan, "2026-12-03", 9 * 60)?.after).toBeUndefined();
    expect(aufbruchNext(plan, "2026-12-03", 10 * 60)).toBeNull();
  });

  it("counts replacements", () => {
    expect(altsText(0, 0)).toBe("Keine dazugenommen");
    expect(altsText(1, 0)).toBe("1 dazu");
    expect(altsText(2, 25)).toBe("2 dazu · 25 min");
  });

  it("shows when a postponed evergreen copy comes back", () => {
    expect(todayMeta({ id: "1", name: "x", spontan: true, dueDate: "2026-12-05", duration: 5 }, NOW, true)).toEqual([{ text: "in 2d", kind: "chip" }]);
    expect(todayMeta({ id: "1", name: "x", dueDate: "2026-11-01" }, NOW, true)).toEqual([]);
  });
});

describe("Einmalig sortieren", () => {
  it("sorts by due date, then private before work, undated last", () => {
    const sorted = sortLong([
      { id: "1", name: "Ohne", ordnung: 1000 },
      { id: "2", name: "Folien", kontext: "arbeit", deadline: "2026-12-10", ordnung: 2000 },
      { id: "3", name: "Steuer", kontext: "privat", deadline: "2026-12-10", ordnung: 3000 },
      { id: "4", name: "Geschenk", deadline: "2026-12-05", ordnung: 4000 },
      { id: "5", name: "Verschoben", spontan: true, dueDate: "2026-12-07" },
      { id: "6", name: "Bericht", kontext: "arbeit", ordnung: 500 },
      { id: "7", name: "Neu", ordnung: 900 },
      { id: "8", name: "B" },
      { id: "9", name: "A" },
    ]);
    expect(sorted.map((t) => t.id)).toEqual(["4", "5", "3", "2", "7", "1", "9", "8", "6"]);
  });

  it("ignores dates the row does not show", () => {
    const sorted = sortLong([
      { id: "kaffee", name: "Kaffeemaschine", longTerm: true, dueDate: "2026-11-20", deadline: "", ordnung: 100 },
      { id: "buch", name: "El Libro", longTerm: true, deadline: "2026-12-04", ordnung: 200 },
    ]);
    expect(sorted.map((t) => t.id)).toEqual(["buch", "kaffee"]);
  });
});
