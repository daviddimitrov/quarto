import { describe, expect, it } from "vitest";

import { allMeta, createBody, dueGroups, editBody, emptyForm, formFields, formOf, formProblem, formTitle, parseEvergreens, shiftedDue, todoView, viewHash } from "./alle";
import type { Task } from "./types";

// Donnerstag, 3. Dezember 2026, 10 Uhr Ortszeit
const NOW = new Date(2026, 11, 3, 10).getTime();
const task = (extra: Partial<Task> = {}): Task => ({ id: "1", name: "Fenster", ...extra });

describe("Alle", () => {
  it("reads the view from the hash", () => {
    expect(todoView("#/todo/alle")).toBe("alle");
    expect(todoView("#/todo")).toBe("heute");
    expect(todoView("")).toBe("heute");
    expect(viewHash("alle")).toBe("#/todo/alle");
    expect(viewHash("heute")).toBe("#/todo");
  });

  it("shows date, rhythm, duration and priority on the right", () => {
    expect(allMeta(task({ dueDate: "2026-12-01", rhythm: "7", duration: 15, priorityLevel: { id: 1, name: "ASAP" } }), NOW)).toEqual({
      date: { text: "-2d", kind: "overdue" },
      rhythm: "7",
      duration: "15m",
      prio: "asap",
    });
    expect(allMeta(task({ deadline: "2026-12-04", dueDate: "2026-12-20" }), NOW).date).toEqual({ text: "morgen", kind: "chip-hot" });
    expect(allMeta(task({ deadline: "2026-12-20" }), NOW).date).toEqual({ text: "in 2w", kind: "chip" });
    expect(allMeta(task({ dueDate: "2026-12-05" }), NOW).date).toEqual({ text: "in 2d", kind: "muted" });
    expect(allMeta(task({ kontext: "arbeit", duration: 15, priorityLevel: { id: 1, name: "ASAP" } }), NOW)).toEqual({
      date: null,
      rhythm: null,
      duration: null,
      prio: null,
    });
  });

  it("groups by the shown date and drops empty groups", () => {
    const names = (tasks: Task[]) => dueGroups(tasks, NOW).map((g) => [g.name, g.tasks.map((t) => t.id)]);
    expect(
      names([
        task({ id: "alt", dueDate: "2026-12-02" }),
        task({ id: "heute", dueDate: "2026-12-03" }),
        task({ id: "morgen", dueDate: "2026-12-04" }),
        task({ id: "frist", dueDate: "2026-12-20", deadline: "2026-12-01" }),
        task({ id: "ohne" }),
        task({ id: "pause", dueDate: "2026-12-02", pausiert: true }),
      ]),
    ).toEqual([
      ["Überfällig", ["alt", "frist"]],
      ["Heute", ["heute"]],
      ["Zukünftig", ["morgen", "ohne"]],
      ["Pausiert", ["pause"]],
    ]);
    expect(names([task({ id: "heute", dueDate: "2026-12-03" })])).toEqual([["Heute", ["heute"]]]);
    expect(names([])).toEqual([]);
  });

  it("moves due dates by a day or a week", () => {
    expect(shiftedDue("tomorrow", NOW)).toBe("2026-12-04");
    expect(shiftedDue("next-week", NOW)).toBe("2026-12-10");
  });

  it("fills the form and builds the request bodies like before", () => {
    expect(emptyForm().priority).toBe("4");
    const t = task({ dueDate: "2026-12-10", rhythm: "do", priorityLevel: { id: 2, name: "HIGH" }, duration: 30, notiz: "n", subtasks: [{ id: "a", name: "A", done: true }] });
    const form = formOf(t);
    expect(form).toEqual({ name: "Fenster", dueDate: "2026-12-10", rhythm: "do", priority: "2", duration: "30", subtasks: "A", notiz: "n", tageszeit: null });
    expect(formOf(task())).toMatchObject({ dueDate: "", rhythm: "", priority: "4", duration: "", subtasks: "", notiz: "" });
    const subs = [{ id: "a", name: "A", done: true }];
    expect(editBody(form, t, "privat", subs)).toEqual({
      name: "Fenster",
      notiz: "n",
      subtasks: subs,
      priorityLevel: { id: 2 },
      duration: 30,
      dueDate: "2026-12-10",
      rhythm: "do",
      today: 0,
      tageszeit: null,
      zuhause: false,
    });
    expect(editBody({ ...form, duration: "" }, t, "arbeit", [])).toMatchObject({ priorityLevel: { id: null }, duration: null });
    expect(editBody(form, task({ evergreen: true }), "privat", [])).toEqual({ name: "Fenster", notiz: "n", subtasks: [], tageszeit: null });
    expect(editBody({ ...form, tageszeit: "abends" }, t, "privat", [])).toMatchObject({ tageszeit: "abends" });
    expect(createBody(form, "arbeit", [])).toMatchObject({ priority_level_id: null, duration: null, kontext: "arbeit", today: 0 });
    expect(createBody({ ...form, duration: "" }, "privat", [])).toMatchObject({ priority_level_id: 2, duration: null, kontext: "privat" });
  });

  it("hides fields and names the dialog by kind", () => {
    expect(formFields(false, "privat")).toEqual({ privateOnly: true, schedule: true });
    expect(formFields(false, "arbeit")).toEqual({ privateOnly: false, schedule: true });
    expect(formFields(true, "privat")).toEqual({ privateOnly: false, schedule: false });
    expect(formTitle(null, "privat")).toBe("Neue Aufgabe");
    expect(formTitle(null, "arbeit")).toBe("Neue Arbeitsaufgabe");
    expect(formTitle(task(), "privat")).toBe("Aufgabe bearbeiten");
    expect(formTitle(task({ evergreen: true }), "privat")).toBe("Evergreen bearbeiten");
  });

  it("reads several evergreens with their kontext", () => {
    expect(parseEvergreens("duschen, a: Onsite, ,a:", "privat")).toEqual([
      { name: "duschen", kontext: "privat" },
      { name: "Onsite", kontext: "arbeit" },
    ]);
    expect(parseEvergreens("Mails", "arbeit")).toEqual([{ name: "Mails", kontext: "arbeit" }]);
  });
});

describe("allMeta bei inaktiven Serien", () => {
  it("zeigt nur Rhythmus und Dauer", () => {
    const t = { id: "a", name: "Adventskalender", inaktiv: true, dueDate: "2026-12-24", rhythm: 1, duration: 5, priorityLevel: { id: 1, name: "ASAP" } } as Task;
    expect(allMeta(t)).toEqual({ date: null, rhythm: "täglich", duration: "5m", prio: null });
    expect(allMeta({ ...t, rhythm: 14 }).rhythm).toBe("alle 14 Tage");
    expect(allMeta({ ...t, rhythm: "do" }).rhythm).toBe("do");
  });
});

describe("Aktiv-Knopf im Fenster", () => {
  it("schickt inaktiv nur beim Umschalten", () => {
    const t = { id: "a", name: "Adventskalender", dueDate: "2026-12-24", rhythm: 1, duration: 5 } as Task;
    expect(editBody(formOf(t), t, "privat", [])).not.toHaveProperty("inaktiv");
    expect(editBody({ ...formOf(t), inaktiv: true }, t, "privat", [])).toMatchObject({ inaktiv: true });
    const ruht = { ...t, inaktiv: true };
    expect(editBody(formOf(ruht), ruht, "privat", [])).not.toHaveProperty("inaktiv");
    expect(editBody({ ...formOf(ruht), inaktiv: false }, ruht, "privat", [])).toMatchObject({ inaktiv: false });
  });
});

describe("formProblem", () => {
  it("nimmt Zahl-Rhythmen der API als Text, sonst wirft Speichern", () => {
    const t = { id: "a", name: "Aufräumen", dueDate: "2026-12-10", rhythm: 1, duration: 6, priorityLevel: { id: 1 } } as Task;
    const f = formOf(t);
    expect(f.rhythm).toBe("1");
    expect(formProblem(f, { privateOnly: true, schedule: true })).toBeNull();
    expect(editBody(f, t, "privat", [])).toMatchObject({ rhythm: "1", duration: 6 });
  });

  const form = { ...emptyForm(), name: "Aufräumen", dueDate: "2026-12-10", rhythm: "1", priority: "1", duration: "6" };
  const all = { privateOnly: true, schedule: true };
  it("lässt eine vollständige Aufgabe durch, auch mit Kommadauer", () => {
    expect(formProblem(form, all)).toBeNull();
    expect(formProblem({ ...form, duration: "6.5" }, all)).toBeNull();
  });
  it("meldet, was fehlt", () => {
    expect(formProblem({ ...form, name: " " }, all)).toMatch(/Namen/);
    expect(formProblem({ ...form, dueDate: "" }, all)).toMatch(/Fälligkeit/);
    expect(formProblem({ ...form, rhythm: "" }, all)).toMatch(/Rhythmus/);
    expect(formProblem({ ...form, duration: "" }, all)).toMatch(/Dauer/);
  });
  it("prüft bei Arbeit und Evergreens nur, was der Dialog zeigt", () => {
    expect(formProblem({ ...form, duration: "" }, { privateOnly: false, schedule: true })).toBeNull();
    expect(formProblem({ ...form, dueDate: "", rhythm: "" }, { privateOnly: false, schedule: false })).toBeNull();
  });
});
