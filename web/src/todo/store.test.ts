import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALTS_MS, TodoStore, UNDO_MS } from "./store";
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
  { id: "c", name: "Steuer", ordnung: 3000, longTerm: true, today: 1 },
];
const LONG: Task[] = [
  { id: "l1", name: "Keller", ordnung: 1000, longTerm: true },
  { id: "l2", name: "Fahrrad", ordnung: 2000, longTerm: true },
];
const EVERGREENS: Task[] = [{ id: "e1", name: "Einkaufen", evergreen: true, subtasks: [{ id: "x", name: "Milch", done: true }] }];

function fakeApi() {
  return {
    today: vi.fn(async () => TODAY),
    long: vi.fn(async () => LONG),
    done: vi.fn(async () => [{ id: "x", name: "Zähne" }]),
    profile: vi.fn(async () => ({ doneToday: 5 })),
    evergreens: vi.fn(async () => EVERGREENS),
    aufbruch: vi.fn(async () => ({ plan: { date: "2026-12-03", arrival: "09:00", steps: [] } })),
    replacements: vi.fn(async (): Promise<Task[]> => []),
    action: vi.fn(async () => undefined),
    putTask: vi.fn(async () => undefined),
    createTask: vi.fn(async () => undefined),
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
    expect(api.action).toHaveBeenCalledWith("done", "a");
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

  it("moves tasks between Heute and Einmalig", async () => {
    await store.load();
    store.run("to-today", ["l2"]);
    expect(ids(store.getState().long)).toEqual(["l1"]);
    const moved = store.getState().today?.find((t) => t.id === "l2");
    expect(moved).toMatchObject({ today: 1, ordnung: 4000 });

    store.run("not-today", ["c"]);
    expect(api.action).toHaveBeenCalledWith("to-today", "l2");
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
    expect(store.getState().error).toBe("1 von 1 Aufgaben konnten nicht aktualisiert werden.");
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
    expect(api.action).toHaveBeenCalledWith("next-week", "b");
    expect(api.action).toHaveBeenCalledWith("to-today", "r1");
    expect(store.getState()).toMatchObject({ pending: null, alts: { taken: ["r1"], minutes: 15, locked: true } });
    store.takeAlt("r2");
    store.takeAlt("r1");
    expect(api.action).toHaveBeenCalledWith("not-today", "r1");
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
    expect(api.action).toHaveBeenCalledWith("tomorrow", "b");
    expect(store.getState().alts).toBeNull();
  });

  it("flushes with keepalive when the app goes away", async () => {
    await store.load();
    store.flush();
    store.run("done", ["a", "b"]);
    api.sendOnClose.mockReturnValueOnce(false);
    store.flush();
    expect(api.sendOnClose).toHaveBeenCalledWith("done", "b");
    expect(api.action).toHaveBeenCalledWith("done", "a");
    expect(store.getState().pending).toBeNull();
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(api.action).toHaveBeenCalledTimes(1);
  });

  it("ticks subtasks, saves details and deadlines", async () => {
    await store.load();
    store.toggleSubtask("b", "s1");
    expect(store.find("b")?.subtasks?.[0].done).toBe(true);
    expect(api.putTask).toHaveBeenCalledWith("b", { subtasks: [{ id: "s1", name: "Spiegel", done: true }] });
    store.toggleSubtask("nope", "s1");

    store.saveDetails("b", "Spiegel\nWanne", "  Glasreiniger  ");
    expect(store.find("b")).toMatchObject({ notiz: "Glasreiniger", subtasks: [{ id: "s1", done: true }, { name: "Wanne", done: false }] });
    store.saveDetails("l1", "", "");
    expect(store.find("l1")?.notiz).toBeNull();
    store.saveDetails("nope", "x", "y");

    store.setDeadline("l1", "2026-12-24");
    expect(api.putTask).toHaveBeenLastCalledWith("l1", { deadline: "2026-12-24" });
    store.setDeadline("l1", "");
    expect(store.find("l1")?.deadline).toBeNull();
    expect(api.putTask).toHaveBeenLastCalledWith("l1", { deadline: "" });
    store.setDeadline("nope", "");

    api.putTask.mockRejectedValueOnce(new Error("500"));
    store.toggleSubtask("b", "s1");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("Änderung konnte nicht gespeichert werden.");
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
    store.quickAdd("  ");
    expect(api.createTask).not.toHaveBeenCalled();
    store.quickAdd("Steuer bis 24.12.2026, a: Folien");
    const created = store.getState().long?.slice(2) ?? [];
    expect(created.map((t) => [t.name, t.kontext, t.deadline, t.ordnung])).toEqual([
      ["Steuer", "privat", "2026-12-24", 3000],
      ["Folien", "arbeit", null, 4000],
    ]);
    expect(created[0].id).toMatch(/^tmp-/);
    expect(api.createTask).toHaveBeenCalledWith({ name: "Folien", spontan: false, longTerm: true, deadline: null, kontext: "arbeit", ordnung: 4000 });

    api.createTask.mockRejectedValueOnce(new Error("500"));
    store.quickAdd("Keller");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("1 von 1 To-dos konnten nicht angelegt werden.");
    const empty = new TodoStore(api, "u", null);
    empty.quickAdd("Erstes");
    expect(empty.getState().long?.[0].ordnung).toBe(1000);
  });

  it("puts an evergreen copy on today", async () => {
    await store.load();
    store.evergreenToToday("e1");
    const copy = store.openToday()[0];
    expect(copy).toMatchObject({ name: "Einkaufen", spontan: true, today: 1, ordnung: 0, subtasks: [{ name: "Milch", done: false }] });
    expect(api.createTask).toHaveBeenCalledWith({ name: "Einkaufen", kontext: "privat", subtasks: [{ id: "x", name: "Milch", done: false }], spontan: true });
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
    expect(api.putTask).toHaveBeenLastCalledWith("b", { ordnung: 0, today: 1 });

    expect(store.move("l2", "today", 1)).toBe(true);
    expect(store.find("l2")).toMatchObject({ ordnung: 500, today: 1 });
    expect(ids(store.getState().long)).toEqual(["l1"]);

    expect(store.move("a", "long", 0)).toBe(false);
    expect(store.move("c", "long", 5)).toBe(true);
    expect(store.find("c")).toMatchObject({ ordnung: 2000, today: 0 });
    expect(ids(store.getState().long)).toEqual(["l1", "c"]);
    expect(store.move("l1", "long", 1)).toBe(true);
    expect(store.move("nope", "today", 0)).toBe(false);
    const empty = new TodoStore(api, "w", null);
    expect(empty.move("x", "today", 0)).toBe(false);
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
});
