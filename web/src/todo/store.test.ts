import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TodoStore, UNDO_MS } from "./store";
import type { Task } from "./types";

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const TASKS: Task[] = [
  { id: "b", name: "Bad", ordnung: 2000, subtasks: [{ id: "s1", name: "Spiegel", done: false }] },
  { id: "a", name: "Küche", ordnung: 1000, kontext: "arbeit" },
];

function fakeApi() {
  return {
    today: vi.fn(async () => TASKS),
    done: vi.fn(async () => [{ id: "x", name: "Zähne" }]),
    profile: vi.fn(async () => ({ doneToday: 5 })),
    action: vi.fn(async () => undefined),
    putTask: vi.fn(async () => undefined),
    sendOnClose: vi.fn(() => true),
  };
}

describe("TodoStore", () => {
  let storage: MemoryStorage;
  let api: ReturnType<typeof fakeApi>;
  let store: TodoStore;

  beforeEach(() => {
    vi.useFakeTimers();
    storage = new MemoryStorage();
    api = fakeApi();
    store = new TodoStore(api, "t", storage as unknown as Storage);
  });
  afterEach(() => vi.useRealTimers());

  it("loads, caches and shows the cache on the next start", async () => {
    expect(store.getState().today).toBeNull();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    await store.load();
    expect(listener).toHaveBeenCalled();
    off();
    expect(store.openToday().map((t) => t.id)).toEqual(["a", "b"]);
    const again = new TodoStore(api, "t", storage as unknown as Storage);
    expect(again.getState()).toMatchObject({ today: TASKS, done: [{ id: "x" }], profile: { doneToday: 5 } });
  });

  it("shares one request while loading and keeps the cache when offline", async () => {
    await Promise.all([store.load(), store.load()]);
    expect(api.today).toHaveBeenCalledTimes(1);
    api.today.mockRejectedValueOnce(new Error("offline"));
    await store.load();
    expect(store.getState().today).toEqual(TASKS);
  });

  it("finishes a task now and sends it after five seconds", async () => {
    await store.load();
    store.run("done", ["a"]);
    expect(store.getState().pending).toMatchObject({ action: "done", label: "Erledigt: Küche" });
    expect(store.openToday().map((t) => t.id)).toEqual(["b"]);
    expect(store.getState().done.map((d) => d.id)).toEqual(["x", "a"]);
    await store.load();
    expect(api.today).toHaveBeenCalledTimes(1);
    expect(api.action).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(api.action).toHaveBeenCalledWith("done", "a");
    expect(store.getState().pending).toBeNull();
    expect(api.today).toHaveBeenCalledTimes(2);
  });

  it("undoes without telling the server", async () => {
    await store.load();
    store.run("done", ["a"]);
    store.undo();
    expect(store.getState().pending).toBeNull();
    expect(store.openToday().map((t) => t.id)).toEqual(["a", "b"]);
    expect(store.getState().done.map((d) => d.id)).toEqual(["x"]);
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    expect(api.action).not.toHaveBeenCalled();
    store.undo();
  });

  it("sends the waiting action when the next one starts", async () => {
    await store.load();
    store.run("done", ["a"]);
    store.run("not-today", ["b"]);
    expect(api.action).toHaveBeenCalledWith("done", "a");
    expect(store.getState().pending).toMatchObject({ action: "not-today", label: "Nicht heute: Bad", seq: 2 });
    expect(store.getState().done.map((d) => d.id)).toEqual(["x", "a"]);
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

  it("ticks subtasks and saves them", async () => {
    await store.load();
    store.toggleSubtask("b", "s1");
    expect(store.find("b")?.subtasks?.[0].done).toBe(true);
    expect(api.putTask).toHaveBeenCalledWith("b", { subtasks: [{ id: "s1", name: "Spiegel", done: true }] });
    store.toggleSubtask("nope", "s1");
    api.putTask.mockRejectedValueOnce(new Error("500"));
    store.toggleSubtask("b", "s1");
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().error).toBe("Änderung konnte nicht gespeichert werden.");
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
    vi.unstubAllGlobals();
  });
});
