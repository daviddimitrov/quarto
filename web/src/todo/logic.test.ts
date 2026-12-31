import { describe, expect, it } from "vitest";

import { addDays, agoText, daysUntil, formatDay, isoDate, parseIso, shortDays, startOfToday } from "./dates";
import {
  eveningText,
  frei,
  hasDetail,
  isWork,
  linkParts,
  openStepsQuestion,
  orderGroup,
  slotOrdnung,
  sortByOrdnung,
  sortToday,
  waitsForEvening,
  nachtRest,
  dauerText,
  hasDue,
  subProgress,
  toDoneItem,
  todayMeta,
} from "./logic";
import type { Task } from "./types";

// Donnerstag, 3. Dezember 2026, 10 Uhr Ortszeit
const NOW = new Date(2026, 11, 3, 10).getTime();
const task = (extra: Partial<Task> = {}): Task => ({ id: "1", name: "Küche", ...extra });

describe("dates", () => {
  it("lets the day end at 2 am", () => {
    expect(isoDate(startOfToday(NOW))).toBe("2026-12-03");
    expect(isoDate(startOfToday(new Date(2026, 11, 4, 1, 30).getTime()))).toBe("2026-12-03");
    expect(isoDate(startOfToday(new Date(2026, 11, 4, 2, 0).getTime()))).toBe("2026-12-04");
    expect(isoDate(addDays(parseIso("2026-12-31"), 1))).toBe("2027-01-01");
  });

  it("counts days and writes them short", () => {
    expect(daysUntil("2026-12-03", NOW)).toBe(0);
    expect(daysUntil("2026-12-10T00:00:00", NOW)).toBe(7);
    expect(daysUntil("2026-11-29", NOW)).toBe(-4);
    expect([0, 1, -1, 5, -3].map(shortDays)).toEqual(["heute", "morgen", "gestern", "in 5d", "-3d"]);
    expect([6, 7, 11, 29, 30, 65, 138, 339, 351, 700].map(shortDays)).toEqual(
      ["in 6d", "in 1w", "in 2w", "in 4w", "in 1m", "in 2m", "in 5m", "in 11m", "in 1y", "in 2y"],
    );
    expect([-6, -10, -45].map(shortDays)).toEqual(["-6d", "-1w", "-1m"]);
    expect([0, 1, 3, 7, 11, 30, 65, 351, 700].map(agoText)).toEqual(
      ["heute", "gestern", "vor 3 Tagen", "vor 1 Woche", "vor 2 Wochen", "vor 1 Monat", "vor 2 Monaten", "vor 1 Jahr", "vor 2 Jahren"],
    );
    expect(formatDay(parseIso("2026-12-03"))).toMatch(/3\. Dez/);
  });
});

describe("frei", () => {
  const text = (extra: Partial<Task>, now = NOW) => {
    const { zahl, text } = frei(task(extra), now);
    return zahl ? `${zahl} ${text}` : text;
  };
  it("counts from today like next_due in the backend", () => {
    expect([1, 7, 13, 14, 30, 180, 365].map((rhythm) => text({ rhythm }))).toEqual(
      ["1 Tag frei", "7 Tage frei", "13 Tage frei", "2 Wochen frei", "1 Monat frei", "6 Monate frei", "1 Jahr frei"],
    );
    // Überfällig zählt ab heute, Vorgezogenes ab dem Termin (Do 3.12. / Fr 4.12.)
    expect(text({ rhythm: "do", dueDate: "2026-11-26" })).toBe("7 Tage frei");
    expect(text({ rhythm: "fr" })).toBe("1 Tag frei");
    expect(text({ rhythm: "fr", dueDate: "2026-12-04" })).toBe("8 Tage frei");
    expect(text({ rhythm: "15.", dueDate: "2026-11-15" })).toBe("12 Tage frei");
    expect(text({ rhythm: "3." })).toBe("1 Monat frei");
    expect(text({ rhythm: "eom" })).toBe("4 Wochen frei");
    expect(text({ rhythm: "31." }, new Date(2027, 0, 31, 10).getTime())).toBe("4 Wochen frei");
    expect(text({ rhythm: "eom" }, new Date(2026, 11, 31, 10).getTime())).toBe("1 Monat frei");
  });
  it("knows tasks that come twice a day", () => {
    const morgens = task({ id: "m", name: "Geschirrspüler", rhythm: 1, tageszeit: "morgens" });
    const abends = task({ id: "a", name: "Geschirrspüler abends", rhythm: 1, tageszeit: "abends" });
    const fertig = (t: Task) => ({ id: t.id, name: t.name });
    expect(frei(morgens, NOW, [abends], [fertig(morgens)]).text).toBe("Frei bis heute Abend");
    expect(frei(abends, NOW, [], [fertig(morgens), fertig(abends)]).text).toBe("Frei bis morgen");
    expect(frei(morgens, NOW, [], [fertig(abends), fertig(morgens)]).text).toBe("Frei bis morgen");
    expect(frei(morgens, NOW, [task({ id: "x", name: "Küche", rhythm: 1, tageszeit: "abends" })], [fertig(morgens)])).toEqual({ zahl: 1, text: "Tag frei" });
  });
  it("calls only real one-offs gone for good", () => {
    expect([{ longTerm: true }, { deadline: "2026-12-07" }].map((t) => text(t))).toEqual(["Für immer weg", "Für immer weg"]);
    expect([{}, { spontan: true }, { rhythm: 0 }].map((t) => text(t))).toEqual(["Geschafft", "Geschafft", "Geschafft"]);
  });
});

describe("logic", () => {
  it("orders like the backend", () => {
    expect([task({ spontan: true }), task(), task({ longTerm: true })].map(orderGroup)).toEqual([0, 1, 2]);
    const list = [task({ id: "a", spontan: true, ordnung: 1000 }), task({ id: "b", ordnung: 2000 }), task({ id: "c", longTerm: true, ordnung: 3000 })];
    expect(slotOrdnung(list, 1)).toBe(2500);
    expect(slotOrdnung(list, 2)).toBe(4000);
    expect(slotOrdnung([], 1)).toBe(1000);
    expect(slotOrdnung([task({ longTerm: true, ordnung: 500 })], 0)).toBe(-500);
    expect(slotOrdnung([task({ ordnung: 3000 }), task({ longTerm: true, ordnung: 2000 })], 1)).toBe(3001);
    expect(sortByOrdnung([task({ id: "x" }), task({ id: "y", ordnung: 5 })]).map((t) => t.id)).toEqual(["y", "x"]);
  });

  it("shows deadline, overdue days and duration on the right", () => {
    expect(todayMeta(task({ deadline: "2026-12-04", duration: 5 }), NOW)).toEqual([
      { text: "morgen", kind: "chip-hot" },
      { text: "5m", kind: "muted" },
    ]);
    expect(todayMeta(task({ deadline: "2026-12-20" }), NOW)).toEqual([{ text: "in 2w", kind: "chip" }]);
    expect(todayMeta(task({ dueDate: "2026-11-29" }), NOW)).toEqual([{ text: "-4d", kind: "overdue" }]);
    expect(todayMeta(task({ deadline: "2026-11-29" }), NOW)).toEqual([{ text: "-4d", kind: "chip-late" }]);
    expect(todayMeta(task({ dueDate: "2026-12-03", duration: 10, kontext: "arbeit" }), NOW)).toEqual([]);
  });

  it("knows work, details and subtask progress", () => {
    expect(isWork({ kontext: "arbeit" })).toBe(true);
    expect(isWork({})).toBe(false);
    expect(hasDetail(task())).toBe(false);
    expect(hasDetail(task({ notiz: "x" }))).toBe(true);
    expect(subProgress()).toEqual({ done: 0, total: 0, pct: 0 });
    expect(subProgress([{ id: "1", name: "a", done: true }, { id: "2", name: "b", done: false }, { id: "3", name: "c", done: false }])).toEqual({
      done: 1,
      total: 3,
      pct: 33,
    });
  });

  it("asks before finishing a task with open steps", () => {
    expect(openStepsQuestion(task())).toBeNull();
    expect(openStepsQuestion(task({ subtasks: [{ id: "1", name: "Spülen", done: false }] }))).toBe("1 Schritt offen (Spülen). Trotzdem fertig?");
    expect(
      openStepsQuestion(task({ subtasks: [{ id: "1", name: "a", done: false }, { id: "2", name: "b", done: false }, { id: "3", name: "c", done: true }] })),
    ).toBe("2 Schritte offen. Trotzdem fertig?");
  });

  it("turns tasks into done items and links into parts", () => {
    expect(toDoneItem(task({ id: 5 as unknown as string }))).toEqual({ id: "5", name: "Küche", kontext: "privat" });
    expect(linkParts("Siehe https://a.de/x und mehr")).toEqual([
      { text: "Siehe " },
      { text: "https://a.de/x", href: "https://a.de/x" },
      { text: " und mehr" },
    ]);
    expect(linkParts("https://a.de")).toEqual([{ text: "https://a.de", href: "https://a.de" }]);
  });
});

describe("sortToday", () => {
  const items = [
    task({ id: "a", ordnung: 1, tageszeit: "abends" }),
    task({ id: "j", ordnung: 2 }),
    task({ id: "t", ordnung: 3 }),
    task({ id: "m2", ordnung: 5, tageszeit: "morgens" }),
    task({ id: "m1", ordnung: 4, tageszeit: "morgens" }),
  ];
  it("ordnet immer morgens, irgendwann, abends", () => {
    expect(sortToday(items).map((t) => t.id)).toEqual(["m1", "m2", "j", "t", "a"]);
  });
  it("ordnet in der Tageszeit nach Prio, dann Dauer (ohne Dauer zuerst)", () => {
    const list = [
      task({ id: "lang", priorityLevel: { id: 2 }, duration: 30 }),
      task({ id: "kurz", priorityLevel: { id: 2 }, duration: 5 }),
      task({ id: "ohne", priorityLevel: { id: 2 } }),
      task({ id: "low", duration: 1 }),
      task({ id: "asap", priorityLevel: { id: 1 }, duration: 20 }),
      task({ id: "arbeit", kontext: "arbeit", duration: 10 }),
      task({ id: "spontan", spontan: true }),
    ];
    expect(sortToday(list).map((t) => t.id)).toEqual(["spontan", "arbeit", "asap", "ohne", "kurz", "lang", "low"]);
  });
  it("Gezogenes steht unter seinem Vorgänger, auch über Tageszeiten", () => {
    const list = [
      task({ id: "m", tageszeit: "morgens" }),
      task({ id: "j" }),
      task({ id: "a", tageszeit: "abends", nach: "oben" }),
      task({ id: "m2", tageszeit: "morgens", nach: "j" }),
      task({ id: "x", nach: "weg" }),
    ];
    expect(sortToday(list).map((t) => t.id)).toEqual(["a", "m", "j", "m2", "x"]);
  });
});

describe("Nacht-Modus", () => {
  it("gilt von 2 bis vor 5 Uhr", () => {
    const at = (h: number, m: number) => nachtRest(new Date(2026, 11, 31, h, m));
    expect([at(1, 59), at(2, 0), at(4, 59), at(5, 0)]).toEqual([0, 180, 1, 0]);
  });
  it("nennt die Restzeit", () => {
    expect([180, 139, 61, 60, 1].map(dauerText)).toEqual(["3 Stunden", "2 Stunden und 19 Minuten", "1 Stunde und 1 Minute", "1 Stunde", "1 Minute"]);
  });
});

describe("waitsForEvening", () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 17, h, m);
  const abends = task({ tageszeit: "abends" });
  it("wartet bis zur Abend-Uhrzeit", () => {
    expect(waitsForEvening(abends, at(14))).toBe(true);
    expect(waitsForEvening(abends, at(17, 59))).toBe(true);
    expect(waitsForEvening(abends, at(18))).toBe(false);
    expect(waitsForEvening(abends, at(1))).toBe(false);
    expect(waitsForEvening(abends, at(17), "16:30")).toBe(false);
  });
  it("ASAP wartet auch, andere Tageszeiten nie", () => {
    expect(waitsForEvening(task({ tageszeit: "abends", priorityLevel: { id: 1 } }), at(14))).toBe(true);
    expect(waitsForEvening(task({ tageszeit: "morgens" }), at(14))).toBe(false);
    expect(waitsForEvening(task(), at(14))).toBe(false);
  });
});

describe("hasDue", () => {
  it("Termin aus Deadline oder Zieltag einer verschobenen Kopie", () => {
    expect(hasDue(task({ deadline: "2027-01-10" }))).toBe(true);
    expect(hasDue(task({ spontan: true, dueDate: "2027-01-10" }))).toBe(true);
    expect(hasDue(task({ dueDate: "2027-01-10" }))).toBe(false);
    expect(hasDue(task())).toBe(false);
  });
});

describe("eveningText", () => {
  it("zeigt Minuten nur, wenn es welche gibt", () => {
    expect(eveningText([{ name: "a", duration: 10 }, { name: "b" }] as Task[])).toBe("2 · 10 min");
    expect(eveningText([{ name: "a" }] as Task[])).toBe("1");
  });
});
