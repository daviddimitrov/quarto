import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, OfflineError } from "./api";
import { ALTS_MS, RETRY_MS, TodoStore, UNDO_MS } from "./store";
import type { Task } from "./types";

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const TODAY: Task[] = [
  { id: "b", name: "Bad", ordnung: 2000, duration: 10, subtasks: [{ id: "s1", name: "Spiegel", done: false }] },
  { id: "a", name: "Küche", ordnung: 1000, kontext: "arbeit" },
  { id: "c", name: "Steuer", ordnung: 3000, duration: 10, longTerm: true, today: 1 },
];
const LONG: Task[] = [
  { id: "l1", name: "Keller", ordnung: 1000, longTerm: true },
  { id: "l2", name: "Fahrrad", ordnung: 2000, longTerm: true },
];
const EVERGREENS: Task[] = [{ id: "e1", name: "Einkaufen", evergreen: true, subtasks: [{ id: "x", name: "Milch", done: true }] }];

const ALL: Task[] = [
  { id: "r1", name: "Staubsaugen", dueDate: "2026-12-01", rhythm: "7", today: 1, priorityLevel: { id: 2, name: "HIGH" }, duration: 20 },
  { id: "r2", name: "Pflanzen", dueDate: "2026-12-05", rhythm: "do", today: 0, subtasks: [{ id: "p", name: "Balkon", done: true }] },
  { id: "e2", name: "Duschen", evergreen: true },
];
const WORK: Task[] = [{ id: "w1", name: "Timesheet", kontext: "arbeit", dueDate: "2026-12-04", rhythm: "fr" }];

function fakeApi() {
  return {
    today: vi.fn(async () => TODAY),
    long: vi.fn(async () => LONG),
    done: vi.fn(async () => [{ id: "x", name: "Zähne" }]),
    profile: vi.fn(async () => ({ doneToday: 5 })),
    evergreens: vi.fn(async () => EVERGREENS),
    all: vi.fn(async (kontext: string): Promise<Task[]> => (kontext === "arbeit" ? WORK : ALL)),
    glueck: vi.fn(async () => ({ heute: "2026-12-28", start: "2026-12-28", momente: [], offen: true, wahl: null })),
    tagebuch: vi.fn(async () => ({ heute: "2026-12-28", start: "2026-12-28", eintraege: [], aus: false, offen: true })),
    bauch: vi.fn(async () => ({ heute: "2026-12-28", start: "2026-12-28", eintraege: [], aus: false, offen: true, plan: "", phasen: [], wechsel: [] })),
    bestellungen: vi.fn(async () => []),
    plan: vi.fn(async () => ({ datum: "2026-12-29", geplant: false, budget: 15, drin: [], aufgaben: [], evergreens: [] })),
    aufbruch: vi.fn(async () => ({ plan: { date: "2026-12-03", arrival: "09:00", steps: [] } })),
    replacements: vi.fn(async (): Promise<Task[]> => []),
    action: vi.fn(async () => undefined),
    putTask: vi.fn(async () => undefined),
    createTask: vi.fn(async () => undefined as never),
    deleteTask: vi.fn(async () => undefined),
    sendOnClose: vi.fn(() => true),
  };
}

const ids = (list: Task[] | null) => (list ?? []).map((t) => t.id);

describe("TodoStore", () => {
  let storage: MemoryStorage;
  let api: ReturnType<typeof fakeApi>;
  let store: TodoStore;

  beforeEach(async () => {
    vi.useFakeTimers();
    storage = new MemoryStorage();
    api = fakeApi();
    store = new TodoStore(api, "t", storage as unknown as Storage);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads, caches and shows the cache on the next start", async () => {
    expect(store.getState().today).toBeNull();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    await store.load();
    expect(listener).toHaveBeenCalled();
    off();
    expect(ids(store.openToday())).toEqual(["a", "b", "c"]);
    const again = new TodoStore(api, "t", storage as unknown as Storage);
    expect(again.getState()).toMatchObject({ today: TODAY, long: LONG, evergreens: EVERGREENS, done: [{ id: "x" }], profile: { doneToday: 5 } });
    expect(again.getState().aufbruch?.arrival).toBe("09:00");
  });

  it("shares one request while loading and keeps what did not arrive", async () => {
    await Promise.all([store.load(), store.load()]);
    expect(api.today).toHaveBeenCalledTimes(1);
    api.today.mockRejectedValueOnce(new Error("offline"));
    api.long.mockResolvedValueOnce([]);
    await store.load();
    expect(store.getState().today).toEqual(TODAY);
    expect(store.getState().long).toEqual([]);
    for (const fn of [api.today, api.long, api.done, api.profile, api.evergreens, api.aufbruch]) fn.mockRejectedValueOnce(new Error("offline"));
    await store.load();
    expect(store.getState().today).toEqual(TODAY);
  });

  it("shows today before slower lists arrive and restarts a hanging load", async () => {
    vi.useFakeTimers();
    api.long.mockReturnValueOnce(new Promise(() => undefined));
    void store.load();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().today).toEqual(TODAY);
    expect(store.getState().long).toBeNull();
    vi.advanceTimersByTime(6000);
    await store.load();
    expect(store.getState().long).toEqual(LONG);
  });

  it("finishes a task now and sends it after five seconds", async () => {
    await store.load();
    store.run("done", ["a"]);
    expect(store.getState().pending).toMatchObject({ action: "done", label: "Erledigt: Küche", ms: UNDO_MS });
    expect(ids(store.openToday())).toEqual(["b", "c"]);
    expect(store.getState().done.map((d) => d.id)).toEqual(["x", "a"]);
    await store.load();
    expect(api.today).toHaveBeenCalledTimes(1);
    expect(api.action).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(api.action).toHaveBeenCalledWith("done", "a", expect.any(String));
    expect(store.getState().pending).toBeNull();
    expect(api.today).toHaveBeenCalledTimes(2);
  });

  it("finishes one-off tasks from Einmalig too", async () => {
    await store.load();
    store.run("done", ["l1"]);
    expect(ids(store.getState().long)).toEqual(["l2"]);
    expect(store.getState().done.map((d) => d.id)).toEqual(["x", "l1"]);
  });

  it("undoes without telling the server", async () => {
    await store.load();
    store.run("done", ["a"]);
    store.undo();
    expect(store.getState().pending).toBeNull();
    expect(ids(store.openToday())).toEqual(["a", "b", "c"]);
    expect(store.getState().done.map((d) => d.id)).toEqual(["x"]);
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    expect(api.action).not.toHaveBeenCalled();
    store.undo();
  });

  it("reopens finished tasks at once and tells the server", async () => {
    await store.load();
    // Noch in der Wartezeit: nur Rückgängig
    store.run("done", ["a"]);
    store.reopen("a");
    expect(ids(store.openToday())).toEqual(["a", "b", "c"]);
    expect(api.action).not.toHaveBeenCalled();

    store.run("done", ["a"]);
    store.run("done", ["b"]);
    store.reopen("a");
    expect(ids(store.openToday())).toContain("a");
    expect(store.getState().done.map((d) => d.id)).toEqual(["x", "b"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.action.mock.calls.map((c) => c.slice(0, 2))).toEqual([["done", "a"], ["done", "b"], ["undone", "a"]]);
    // Ohne gemerkte Aufgabe (Planta) passiert nichts
    api.action.mockClear();
    store.reopen("x");
    expect(api.action).not.toHaveBeenCalled();
  });

  it("moves tasks between Heute and Einmalig", async () => {
    await store.load();
    store.run("to-today", ["l2"]);
    expect(ids(store.getState().long)).toEqual(["l1"]);
    const moved = store.getState().today?.find((t) => t.id === "l2");
    expect(moved).toMatchObject({ today: 1, ordnung: 4000 });

    store.run("not-today", ["c"]);
    expect(api.action).toHaveBeenCalledWith("to-today", "l2", expect.any(String));
    expect(ids(store.getState().long)).toEqual(["l1", "c"]);
    expect(store.getState().long?.[1].today).toBe(0);

    store.run("tomorrow", ["b"]);
    expect(ids(store.openToday())).toEqual(["a", "l2"]);
    expect(store.getState().pending?.label).toBe("Auf morgen: Bad");
  });

  it("reports failed actions", async () => {
    await store.load();
    api.action.mockRejectedValueOnce(new Error("500"));
    store.run("done", ["a"]);
    await store.commit();
    expect(store.getState().error).toBe("Erledigt hat nicht geklappt.");
    store.dismissError();
    expect(store.getState().error).toBeNull();
    await store.commit();
  });

  it("offers replacements for a task taken off today", async () => {
    await store.load();
    api.replacements.mockResolvedValueOnce([
      { id: "r1", name: "Fenster", duration: 15 },
      { id: "r2", name: "Staub" },
    ]);
    store.run("next-week", ["b"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.replacements).toHaveBeenCalledWith("b");
    expect(store.getState().alts).toMatchObject({ taken: [], locked: false });
    expect(store.getState().pending?.ms).toBe(ALTS_MS);
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(api.action).not.toHaveBeenCalled();

    store.takeAlt("r1");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.action).toHaveBeenCalledWith("next-week", "b", expect.any(String));
    expect(api.action).toHaveBeenCalledWith("to-today", "r1", expect.any(String));
    expect(store.getState()).toMatchObject({ pending: null, alts: { taken: ["r1"], minutes: 15, locked: true } });
    store.takeAlt("r2");
    store.takeAlt("r1");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.action).toHaveBeenCalledWith("not-today", "r1", expect.any(String));
    expect(store.getState().alts).toMatchObject({ taken: ["r2"], minutes: 0 });
    store.takeAlt("nope");
    store.closeAlts();
    expect(store.getState().alts).toBeNull();
    store.takeAlt("r2");
  });

  it("drops replacements that come too late or empty", async () => {
    await store.load();
    store.run("tomorrow", ["b"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().alts).toBeNull();

    let resolve: (t: Task[]) => void = () => undefined;
    api.replacements.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    store.run("tomorrow", ["a"]);
    store.undo();
    resolve([{ id: "r1", name: "Fenster" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().alts).toBeNull();

    api.replacements.mockRejectedValueOnce(new Error("500"));
    store.run("not-today", ["a"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().alts).toBeNull();
    // Mehrere oder aus Einmalig: keine Vorschläge
    store.run("tomorrow", ["l1"]);
    expect(api.replacements).toHaveBeenCalledTimes(3);
  });

  it("keeps locked replacements when the next action commits", async () => {
    await store.load();
    api.replacements.mockResolvedValueOnce([{ id: "r1", name: "Fenster" }]);
    store.run("tomorrow", ["b"]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(ALTS_MS);
    expect(api.action).toHaveBeenCalledWith("tomorrow", "b", expect.any(String));
    expect(store.getState().alts).toBeNull();
  });

  it("flushes with keepalive when the app goes away and keeps the changes until confirmed", async () => {
    await store.load();
    store.flush();
    store.run("done", ["a", "b"]);
    store.flush();
    expect(api.sendOnClose).toHaveBeenCalledWith("done", "a", expect.any(String));
    expect(api.sendOnClose).toHaveBeenCalledWith("done", "b", expect.any(String));
    expect(api.action).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ pending: null, queued: 2 });
    // Die App kommt zurück: dieselben Kennungen noch einmal, der Server erkennt sie wieder
    const ops = api.sendOnClose.mock.calls.map((c) => (c as unknown as string[])[2]);
    await store.load();
    expect(api.action.mock.calls.map((c) => (c as unknown as string[])[2])).toEqual(ops);
    expect(store.getState().queued).toBe(0);
  });

  it("schaltet eine Serie inaktiv und wieder ein", async () => {
    vi.setSystemTime(new Date(2026, 11, 26, 12));
    api.today.mockResolvedValue([...TODAY, ALL[0]]);
    store.setView("alle");
    await vi.advanceTimersByTimeAsync(0);
    store.setInaktiv("r1", true);
    expect(ids(store.getState().today)).not.toContain("r1");
    expect(store.getState().all?.[0]).toMatchObject({ inaktiv: true, today: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putTask).toHaveBeenLastCalledWith("r1", { inaktiv: true });
    // Alter Termin zählt ab heute, ein künftiger bleibt
    store.setInaktiv("r1", false);
    expect(store.find("r1")).toMatchObject({ inaktiv: false, dueDate: "2026-12-26" });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putTask).toHaveBeenLastCalledWith("r1", { inaktiv: false });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    store.setInaktiv("r2", false);
    expect(store.find("r2")?.dueDate).toBe("2026-12-05");
  });

  it("ticks subtasks, saves details and deadlines", async () => {
    await store.load();
    store.toggleSubtask("b", "s1");
    expect(store.find("b")?.subtasks?.[0].done).toBe(true);
    expect(api.putTask).toHaveBeenCalledWith("b", { subtaskDone: { id: "s1", done: true } });
    store.toggleSubtask("nope", "s1");

    store.saveDetails("b", "Spiegel\nWanne", "  Glasreiniger  ", "morgens", true);
    expect(store.find("b")).toMatchObject({ notiz: "Glasreiniger", tageszeit: "morgens", zuhause: true, subtasks: [{ id: "s1", done: true }, { name: "Wanne", done: false }] });
    store.saveDetails("l1", "", "", null, false);
    expect(store.find("l1")?.notiz).toBeNull();
    store.saveDetails("nope", "x", "y", null, false);

    vi.setSystemTime(new Date(2026, 11, 3, 12));
    store.setDeadline("l1", "2026-12-24");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putTask).toHaveBeenLastCalledWith("l1", { deadline: "2026-12-24" });
    store.setDeadline("l1", "");
    expect(store.find("l1")?.deadline).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putTask).toHaveBeenLastCalledWith("l1", { deadline: "" });
    store.setDeadline("nope", "");

    api.putTask.mockRejectedValueOnce(new Error("500"));
    store.toggleSubtask("b", "s1");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("Nicht gespeichert");
  });

  it("keeps changes without a connection and sends them later, also after a restart", async () => {
    await store.load();
    api.action.mockRejectedValue(new OfflineError());
    api.createTask.mockRejectedValue(new OfflineError());
    store.run("done", ["a"]);
    await store.commit();
    store.quickAdd("Milch");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState()).toMatchObject({ offline: true, queued: 2, error: null });
    expect(ids(store.openToday())).toEqual(["b", "c"]);

    // Neu laden zeigt nicht den alten Stand vom Server, solange etwas wartet
    api.today.mockClear();
    await store.load();
    expect(api.today).not.toHaveBeenCalled();
    expect(ids(store.openToday())).toEqual(["b", "c"]);

    // App wird geschlossen und neu geöffnet: die Warteschlange ist noch da
    const again = new TodoStore(api, "t", storage as unknown as Storage);
    expect(again.getState().queued).toBe(2);
    expect(store.getState().long?.at(-1)?.name).toBe("Milch");

    api.action.mockResolvedValue(undefined);
    api.createTask.mockResolvedValue(undefined as never);
    const op = (api.action.mock.calls[0] as unknown as string[])[2];
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(store.getState()).toMatchObject({ offline: false, queued: 0 });
    expect((api.action.mock.calls.at(-1) as unknown as string[])[2]).toBe(op);
    expect(api.createTask).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Milch", op: expect.stringMatching(/^[a-f0-9]{32}$/) }));
    expect(api.today).toHaveBeenCalled();

    await again.load();
    expect(again.getState().queued).toBe(0);
  });

  it("drops changes for tasks that are already gone without an error", async () => {
    await store.load();
    api.action.mockRejectedValueOnce(new ApiError(404, "weg"));
    store.run("done", ["a"]);
    await store.commit();
    expect(store.getState()).toMatchObject({ error: null, queued: 0 });
  });

  it("deletes right away", async () => {
    await store.load();
    store.remove("l1");
    expect(ids(store.getState().long)).toEqual(["l2"]);
    expect(api.deleteTask).toHaveBeenCalledWith("l1");
    api.deleteTask.mockRejectedValueOnce(new Error("500"));
    store.remove("l2");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("Löschen fehlgeschlagen.");
  });

  it("adds one-off tasks from the quick field", async () => {
    await store.load();
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    store.quickAdd("  ");
    expect(api.createTask).not.toHaveBeenCalled();
    store.quickAdd("Steuer bis 24.12.2026, a: Folien");
    const created = store.getState().long?.slice(2) ?? [];
    expect(created.map((t) => [t.name, t.kontext, t.deadline, t.ordnung])).toEqual([
      ["Steuer", "privat", "2026-12-24", 3000],
      ["Folien", "arbeit", null, 4000],
    ]);
    expect(created[0].id).toMatch(/^tmp-/);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.createTask).toHaveBeenCalledWith({ name: "Folien", spontan: false, longTerm: true, deadline: null, kontext: "arbeit", today: 0, ordnung: 4000, op: expect.any(String) });

    api.createTask.mockRejectedValueOnce(new Error("500"));
    store.quickAdd("Keller");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("Keller konnte nicht angelegt werden.");
    const empty = new TodoStore(api, "u", null);
    empty.quickAdd("Erstes");
    expect(empty.getState().long?.[0].ordnung).toBe(1000);
  });

  it("puts one-off tasks due today or earlier straight on today", async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    await store.load();
    const long = ids(store.getState().long ?? []);
    store.quickAdd("Paket bis heute, Keller bis morgen");
    expect(store.getState().today?.at(-1)).toMatchObject({ name: "Paket", today: 1, deadline: "2026-12-03" });
    expect(store.getState().long?.at(-1)).toMatchObject({ name: "Keller", today: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.createTask).toHaveBeenCalledWith(expect.objectContaining({ name: "Paket", today: 1 }));

    store.setDeadline("l1", "2026-12-01");
    expect(long).toContain("l1");
    expect(ids(store.getState().long ?? [])).not.toContain("l1");
    expect(store.find("l1")).toMatchObject({ today: 1, deadline: "2026-12-01" });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putTask).toHaveBeenLastCalledWith("l1", { deadline: "2026-12-01", today: 1, ordnung: expect.any(Number) });
  });

  it("puts an evergreen copy on today", async () => {
    await store.load();
    store.evergreenToToday("e1");
    const copy = store.openToday()[0];
    expect(copy).toMatchObject({ name: "Einkaufen", spontan: true, today: 1, ordnung: 0, subtasks: [{ name: "Milch", done: false }] });
    expect(api.createTask).toHaveBeenCalledWith({ name: "Einkaufen", kontext: "privat", subtasks: [{ id: "x", name: "Milch", done: false }], spontan: true, op: expect.any(String) });
    store.evergreenToToday("nope");
    api.createTask.mockRejectedValueOnce(new Error("500"));
    store.evergreenToToday("e1");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("Konnte nicht auf heute gesetzt werden.");
    new TodoStore({ ...api, evergreens: vi.fn(async () => [{ id: "e2", name: "Arbeit", evergreen: true, kontext: "arbeit" as const }]) }, "v", null)
      .load()
      .catch(() => undefined);
  });

  it("reorders by dragging and only lets one-off tasks back into Einmalig", async () => {
    await store.load();
    expect(store.move("b", "today", 0)).toBe(true);
    expect(store.find("b")?.ordnung).toBe(0);
    expect(ids(store.openToday())).toEqual(["b", "a", "c"]);
    expect(api.putTask).toHaveBeenLastCalledWith("b", { ordnung: 0, today: 1, nach: "oben" });

    expect(store.move("l2", "today", 1)).toBe(true);
    expect(store.find("l2")).toMatchObject({ ordnung: 500, today: 1, nach: "b" });
    expect(ids(store.getState().long)).toEqual(["l1"]);

    expect(store.move("a", "long", 0)).toBe(false);
    expect(store.move("c", "long", 0)).toBe(true);
    expect(store.find("c")).toMatchObject({ ordnung: 2000, today: 0, nach: null });
    expect(ids(store.getState().long)).toEqual(["l1", "c"]);
    expect(store.move("l1", "long", 1)).toBe(true);
    expect(store.move("l1", "long", 0, true)).toBe(true);
    expect(store.find("l1")?.woche).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putTask).toHaveBeenLastCalledWith("l1", expect.objectContaining({ today: 0, woche: true }));
    expect(store.move("nope", "today", 0)).toBe(false);
    const empty = new TodoStore(api, "w", null);
    expect(empty.move("x", "today", 0)).toBe(false);
  });

  it("keeps caches for the other views and updates the departure strip", () => {
    store.remember("media", [{ id: "m" }]);
    expect(new TodoStore(api, "t", storage as unknown as Storage).cached("media")).toEqual([{ id: "m" }]);
    store.setAufbruch(null);
    expect(store.getState().aufbruch).toBeNull();
    store.setGlueck({ heute: "2026-12-28", start: "2026-12-28", momente: [], offen: false, wahl: null });
    expect(new TodoStore(api, "t", storage as unknown as Storage).getState().glueck?.offen).toBe(false);
    store.setPlan({ datum: "2026-12-29", geplant: true, budget: 15, drin: ["b"], aufgaben: [], evergreens: [] });
    expect(new TodoStore(api, "t", storage as unknown as Storage).getState().plan?.drin).toEqual(["b"]);
    store.setView("kino");
    expect(store.getState().view).toBe("kino");
  });

  it("survives broken or blocked storage", () => {
    storage.setItem("t.today", "{kaputt");
    expect(new TodoStore(api, "t", storage as unknown as Storage).getState().today).toBeNull();
    const blocked = { getItem: () => null, setItem: () => { throw new Error("voll"); } } as unknown as Storage;
    const s = new TodoStore(api, "t", blocked);
    expect(() => s.dismissError()).not.toThrow();
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("blockiert");
      },
    });
    expect(new TodoStore(api, "t").getState().done).toEqual([]);
  });

  describe("Alle", () => {
    beforeEach(async () => {
      vi.setSystemTime(new Date(2026, 11, 3, 10));
      store.setView("alle");
      await vi.waitFor(() => expect(store.getState().all).not.toBeNull());
    });

    it("loads the chosen kontext, remembers it and caches each list", async () => {
      expect(ids(store.getState().all)).toEqual(["r1", "r2", "e2"]);
      expect(api.all).toHaveBeenLastCalledWith("privat");
      store.setView("alle");
      store.setAllKontext("privat");
      expect(api.all).toHaveBeenCalledTimes(1);
      store.setAllKontext("arbeit");
      expect(store.getState().all).toBeNull();
      await vi.waitFor(() => expect(ids(store.getState().all)).toEqual(["w1"]));
      const again = new TodoStore(api, "t", storage as unknown as Storage);
      expect(again.getState()).toMatchObject({ allKontext: "arbeit", all: WORK });
      store.setAllKontext("privat");
      expect(ids(store.getState().all)).toEqual(["r1", "r2", "e2"]);
      // Antwort für einen inzwischen gewechselten Kontext wird verworfen
      let answer: (v: Task[]) => void = () => undefined;
      api.all.mockImplementationOnce(() => new Promise<Task[]>((r) => (answer = r)));
      store.setAllKontext("arbeit");
      store.setAllKontext("privat");
      answer([]);
      await Promise.resolve();
      expect(ids(store.getState().all)).toEqual(["r1", "r2", "e2"]);
      store.setView("heute");
      api.all.mockClear();
      await store.load();
      expect(api.all).not.toHaveBeenCalled();
    });

    it("keeps rows in place: today flag, new due date, done after the undo time", async () => {
      store.run("not-today", ["r1"]);
      expect(store.find("r1")?.today).toBe(0);
      expect(store.getState().pending?.label).toBe("Nicht heute: Staubsaugen");
      expect(api.replacements).not.toHaveBeenCalled();
      store.run("to-today", ["r2"]);
      expect(api.action).toHaveBeenCalledWith("not-today", "r1", expect.any(String));
      expect(store.find("r2")?.today).toBe(1);
      store.undo();
      expect(store.find("r2")?.today).toBe(0);

      store.run("tomorrow", ["r2"]);
      expect(store.find("r2")).toMatchObject({ dueDate: "2026-12-04", today: 0 });
      store.run("next-week", ["r1"]);
      expect(store.find("r1")?.dueDate).toBe("2026-12-10");
      store.undo();
      expect(store.find("r1")?.dueDate).toBe("2026-12-01");

      store.run("done", ["r1"]);
      expect(ids(store.getState().all)).toContain("r1");
      expect(store.getState().pending).toMatchObject({ action: "done", ids: ["r1"] });
      await vi.advanceTimersByTimeAsync(UNDO_MS);
      expect(api.action).toHaveBeenLastCalledWith("done", "r1", expect.any(String));
    });

    it("saves the task dialog and keeps it open on errors", async () => {
      const form = { name: " Fenster ", dueDate: "2026-12-10", rhythm: "30", priority: "3", duration: "45", subtasks: "Innen\nAußen", notiz: "", tageszeit: null };
      expect(await store.saveTask(null, form)).toBe(true);
      expect(api.createTask).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: "Fenster", priority_level_id: 3, duration: 45, kontext: "privat", today: 0, dueDate: "2026-12-10", rhythm: "30" }),
      );
      expect(await store.saveTask("r2", { ...form, subtasks: "Balkon\nKüche" })).toBe(true);
      const body = (api.putTask.mock.calls.at(-1) as unknown as [string, Task])[1];
      expect(body.subtasks?.[0]).toEqual({ id: "p", name: "Balkon", done: true });
      expect(body).toMatchObject({ priorityLevel: { id: 3 }, duration: 45, today: 0 });
      expect(await store.saveTask("e2", form)).toBe(true);
      expect(api.putTask).toHaveBeenLastCalledWith("e2", { name: "Fenster", notiz: "", subtasks: expect.any(Array), tageszeit: null });

      api.putTask.mockRejectedValueOnce(new Error("500"));
      expect(await store.saveTask("r1", form)).toBe(false);
      expect(store.getState().error).toBe("Nicht gespeichert");
      api.createTask.mockRejectedValueOnce(new Error("500"));
      expect(await store.saveTask(null, form)).toBe(false);
      expect(store.getState().error).toBe("Anlegen fehlgeschlagen.");
      api.putTask.mockRejectedValueOnce(new ApiError(500, "PUT", "An error occurred"));
      expect(await store.saveTask("r1", form)).toBe(false);
      expect(store.getState().error).toBe("Nicht gespeichert (Server 500)");
      api.putTask.mockRejectedValueOnce(new OfflineError());
      expect(await store.saveTask("r1", form)).toBe(false);
      expect(store.getState().error).toBe("Keine Verbindung, nichts gespeichert.");
      expect(await store.saveTask("r1", form)).toBe(true);
      expect(store.getState().error).toBeNull();
    });

    it("adds evergreens, copies them to today and deletes", async () => {
      store.addEvergreens("Lesen, a: Onsite, ");
      expect(store.getState().all?.filter((t) => t.evergreen).map((t) => t.name)).toEqual(["Duschen", "Lesen"]);
      expect(api.createTask).toHaveBeenCalledWith({ name: "Onsite", evergreen: true, kontext: "arbeit" });
      store.addEvergreens(" , ");
      expect(api.createTask).toHaveBeenCalledTimes(2);
      api.createTask.mockRejectedValueOnce(new Error("500"));
      store.addEvergreens("Joggen");
      await vi.waitFor(() => expect(store.getState().error).toBe("Nicht alle Evergreens konnten angelegt werden."));

      store.evergreenToToday("e2");
      expect(store.getState().today?.at(-1)).toMatchObject({ name: "Duschen", spontan: true });
      store.remove("r2");
      expect(ids(store.getState().all)).not.toContain("r2");
      store.toggleSubtask("r1", "none");
      expect(api.putTask).not.toHaveBeenCalledWith("r1", expect.anything());
    });
  });
});
