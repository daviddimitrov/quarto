import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, OfflineError, type EinkaufApi, type Group, type State } from "./api";
import { applyOp, EinkaufStore, newId, QUEUE_KEY, RETRY_MS, STATE_KEY } from "./offline";

function group(name: string, ids: string[], extra: Partial<Group> = {}): Group {
  const done = extra.done ?? false;
  return { key: `${name.toLowerCase()}|${extra.unit ?? ""}|${done ? 1 : 0}`, name, unit: "", qty: null, done, ids, origins: [], editable: true, ...extra };
}

function state(list: Group[] = [], extra: Partial<State> = {}): State {
  return { units: [], list, staples: [], recipes: [], meals: [], suggestions: [], ...extra };
}

class Memory implements Storage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  clear = () => this.data.clear();
  getItem = (k: string) => this.data.get(k) ?? null;
  key = (i: number) => [...this.data.keys()][i] ?? null;
  removeItem = (k: string) => void this.data.delete(k);
  setItem = (k: string, v: string) => void this.data.set(k, v);
}

describe("applyOp", () => {
  it("adjusts a group from recipes or removes it", () => {
    const quark = group("Quark", ["a", "b"], { key: "quark|kg|0", qty: 450, unit: "g", origins: ["Lasagne", "Pfannkuchen"], editable: false });
    const s = state([quark, group("Brot", ["c"])]);
    const less = applyOp(s, { type: "adjust", ids: ["a", "b"], qty: 200, unit: "g" });
    expect(less.list[0]).toMatchObject({ name: "Quark", qty: 200, unit: "g", key: "quark|kg|0", ids: ["a", "b"] });
    const gone = applyOp(s, { type: "adjust", ids: ["a", "b"], qty: null, unit: "g" });
    expect(gone.list.map((g) => g.name)).toEqual(["Brot"]);
    // Einheit wechseln: landet bei einer passenden Gruppe
    const merged = applyOp(state([group("Brot", ["c"]), group("Brot", ["d"], { unit: "Stück", qty: 1 })]), { type: "adjust", ids: ["c"], qty: 2, unit: "Stück" });
    expect(merged.list).toHaveLength(1);
    expect(merged.list[0]).toMatchObject({ qty: 3, ids: ["c", "d"] });
  });

  it("checks a group and merges it with the bought one", () => {
    const s = state([group("Brot", ["a"]), group("Brot", ["b"], { done: true })]);
    const next = applyOp(s, { type: "check", ids: ["a"], done: true });
    expect(next.list).toEqual([{ ...group("Brot", ["a", "b"], { done: true }), editable: false }]);
  });

  it("adds a line or adds up the quantity", () => {
    const s = state([group("Quark", ["a"], { unit: "g", qty: 200, key: "quark|g|0" })]);
    const added = applyOp(s, { type: "add", id: "x", item: { name: "quark", qty: 250, unit: "g" } });
    expect(added.list).toHaveLength(1);
    expect(added.list[0]).toMatchObject({ name: "Quark", qty: 450, ids: ["a", "x"], editable: false });
    const brot = applyOp(s, { type: "add", id: "y", item: { name: "Brot", qty: null, unit: "" } });
    expect(brot.list[1]).toMatchObject({ name: "Brot", qty: null, ids: ["y"], editable: true, done: false });
    const twice = applyOp(brot, { type: "add", id: "z", item: { name: "Brot", qty: null, unit: "" } });
    expect(twice.list[1]).toMatchObject({ qty: null, ids: ["y", "z"] });
  });

  it("files a line added offline under its known category, unknown ones under Sonstiges", () => {
    const s = state([], { suggestions: [{ name: "Äpfel", unit: "Stück", category: "obst-gemuese", stores: ["dm"] }] });
    const added = applyOp(s, { type: "add", id: "x", item: { name: "äpfel", qty: 3, unit: "Stück" } });
    expect(added.list[0].category).toBe("obst-gemuese");
    expect(added.list[0].stores).toEqual(["dm"]);
    const moved = applyOp(added, { type: "stores", name: "äpfel", stores: ["", "dm"] });
    expect([moved.list[0].stores, moved.suggestions[0].stores]).toEqual([["", "dm"], ["", "dm"]]);
    // Neuer Artikel: erst der Laden, dann die Zeile, beides noch ohne Server
    const fresh = applyOp(applyOp(s, { type: "stores", name: "Trüffelöl", stores: ["dm"] }), { type: "add", id: "t", item: { name: "Trüffelöl", qty: null, unit: "" } });
    expect(fresh.list[0].stores).toEqual(["dm"]);
    const other = applyOp(s, { type: "add", id: "y", item: { name: "Geschenkband", qty: null, unit: "" } });
    expect(other.list[0].category).toBe("sonstiges");
  });

  it("finishes only the given bought lines", () => {
    const s = state([group("Brot", ["a"], { done: true }), group("Milch", ["b"], { done: true }), group("Eier", ["c"])]);
    const next = applyOp(s, { type: "finish", ids: ["a", "c"] });
    expect(next.list.map((g) => g.name)).toEqual(["Milch", "Eier"]);
  });

  it("puts a staple on the list and takes it off again", () => {
    const staple = { id: "s", list: "haushalt" as const, name: "Klopapier", qty: 1, unit: "Packung", open: false };
    const s = state([], { staples: [staple] });
    const on = applyOp(s, { type: "staple", id: "s", open: true, line: "l" });
    expect(on.staples[0].open).toBe(true);
    expect(on.list[0]).toMatchObject({ name: "Klopapier", qty: 1, unit: "Packung", ids: ["l"], origins: ["Haushalt"], editable: false });
    expect(applyOp(on, { type: "staple", id: "s", open: true, line: "m" })).toBe(on);
    const off = applyOp(on, { type: "staple", id: "s", open: false, line: "n" });
    expect(off.list).toEqual([]);
    expect(off.staples[0].open).toBe(false);
    expect(applyOp(s, { type: "staple", id: "weg", open: true, line: "l" })).toBe(s);
  });

  it("makes server style ids", () => {
    expect(newId()).toMatch(/^[a-f0-9]{32}$/);
  });
});

function fakeApi(overrides: Partial<Record<keyof EinkaufApi, unknown>> = {}) {
  return {
    state: vi.fn(async () => state([group("Brot", ["a"])])),
    checkLines: vi.fn(async (ids: string[], done: boolean) => state([group("Brot", ids, { done })])),
    addLine: vi.fn(async () => state()),
    finish: vi.fn(async () => state()),
    toggleStaple: vi.fn(async () => state()),
    ...overrides,
  } as unknown as EinkaufApi;
}

describe("EinkaufStore", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads, saves the state and shows it on the next start without network", async () => {
    const storage = new Memory();
    const api = fakeApi();
    const store = new EinkaufStore(api, storage);
    expect(store.getView().state).toBeNull();
    await store.refresh();
    expect(store.getView()).toMatchObject({ offline: false, pending: 0, error: null });
    expect(JSON.parse(storage.getItem(STATE_KEY) ?? "{}").state.list[0].name).toBe("Brot");

    const offlineApi = fakeApi({ state: vi.fn(async () => Promise.reject(new OfflineError())) });
    const again = new EinkaufStore(offlineApi, storage);
    expect(again.getView().state?.list[0].name).toBe("Brot");
    await again.refresh();
    expect(again.getView()).toMatchObject({ offline: true, error: null });
    expect(again.getView().savedAt).toBeTruthy();
  });

  it("queues changes offline and sends them in order later", async () => {
    const storage = new Memory();
    let online = false;
    const offline = async () => Promise.reject(new OfflineError());
    const api = fakeApi();
    const check = api.checkLines;
    api.checkLines = vi.fn((...args: [string[], boolean]) => (online ? check(...args) : offline()));
    api.addLine = vi.fn(async () => (online ? state([group("Brot", ["a"], { done: true }), group("Eier", ["e"])]) : offline()));
    const store = new EinkaufStore(api, storage);
    await store.refresh();

    await store.push({ type: "check", ids: ["a"], done: true });
    await store.push({ type: "add", id: "e", item: { name: "Eier", qty: 3, unit: "Stück" } });
    const view = store.getView();
    expect(view).toMatchObject({ offline: true, pending: 2 });
    expect(view.state?.list.map((g) => [g.name, g.done])).toEqual([
      ["Brot", true],
      ["Eier", false],
    ]);
    expect(JSON.parse(storage.getItem(QUEUE_KEY) ?? "[]")).toHaveLength(2);

    // App neu gestartet, Netz wieder da
    online = true;
    const restarted = new EinkaufStore(api, storage);
    expect(restarted.getView().pending).toBe(2);
    await restarted.refresh();
    expect(restarted.getView()).toMatchObject({ offline: false, pending: 0 });
    expect(restarted.getView().state?.list.map((g) => g.name)).toEqual(["Brot", "Eier"]);
    expect(api.addLine).toHaveBeenLastCalledWith({ name: "Eier", qty: 3, unit: "Stück" }, "e");
    expect(storage.getItem(QUEUE_KEY)).toBe("[]");
  });

  it("shows a cooked meal as gone before the server answers and retries without network", async () => {
    const meals = ["m1", "m2", "m3"].map((id) => ({ id, recipe: id === "m3" ? "dal" : "pizza", name: id, created: "" }));
    const api = fakeApi({
      state: vi.fn(async () => state([], { meals })),
      recipeCooked: vi.fn(async () => state([], { meals })),
      deactivateMeal: vi.fn().mockRejectedValueOnce(new OfflineError()).mockResolvedValueOnce(state([], { meals: meals.slice(1) })).mockResolvedValueOnce(state([], { meals: meals.slice(2) })),
    });
    const store = new EinkaufStore(api, new Memory());
    await store.refresh();
    const ids = () => store.getView().state?.meals.map((m) => m.id);
    const sent = store.push({ type: "cooked", recipe: "pizza", meals: ["m1", "m2"] });
    expect(ids()).toEqual(["m3"]);
    await sent;
    expect([ids(), store.getView().pending]).toEqual([["m3"], 1]);
    await store.flush();
    expect([ids(), store.getView().pending]).toEqual([["m3"], 0]);
  });

  it("drops a change the server rejects and keeps going", async () => {
    const api = fakeApi({ checkLines: vi.fn(async () => Promise.reject(new ApiError("not found (404)", 404))) });
    const store = new EinkaufStore(api, new Memory());
    await store.push({ type: "check", ids: ["weg"], done: true });
    await store.push({ type: "finish", ids: ["a"] });
    expect(store.getView()).toMatchObject({ pending: 0, error: null });
    expect(api.finish).toHaveBeenCalledWith(["a"]);
    await store.push({ type: "check", ids: ["weg"], done: true });
    expect(store.getView().error).toBe("not found (404)");
    store.dismiss();
    expect(store.getView().error).toBeNull();
  });

  it("keeps changes when the login or the server fails", async () => {
    const api = fakeApi({ checkLines: vi.fn(async () => Promise.reject(new Error("Anmeldung abgelaufen"))) });
    const store = new EinkaufStore(api, new Memory());
    await store.push({ type: "check", ids: ["a"], done: true });
    expect(store.getView()).toMatchObject({ pending: 1, offline: false, error: "Anmeldung abgelaufen" });
    vi.mocked(api.checkLines).mockRejectedValueOnce(new ApiError("Internal (500)", 500));
    await store.flush();
    expect(store.getView()).toMatchObject({ pending: 1, error: "Internal (500)" });
    vi.mocked(api.checkLines).mockRejectedValueOnce("kaputt");
    await store.flush();
    expect(store.getView()).toMatchObject({ pending: 1, error: "kaputt" });
  });

  it("sends staple toggles with a target", async () => {
    const api = fakeApi();
    const store = new EinkaufStore(api, new Memory());
    await store.push({ type: "staple", id: "s", open: true, line: "l" });
    expect(api.toggleStaple).toHaveBeenCalledWith("s", true, "l");
  });

  it("explains online only changes without network", async () => {
    const api = fakeApi();
    const store = new EinkaufStore(api, new Memory());
    await store.run(async () => Promise.reject(new OfflineError()));
    expect(store.getView().error).toBe("Offline");
    await store.run(async () => Promise.reject("kaputt"));
    expect(store.getView().error).toBe("kaputt");
    await store.run(api.state);
    expect(store.getView()).toMatchObject({ error: null, offline: false });
  });

  it("never lets an older answer win", async () => {
    let release: (s: State) => void = () => {};
    const slow = new Promise<State>((resolve) => (release = resolve));
    const store = new EinkaufStore(fakeApi(), new Memory());
    const first = store.run(() => slow);
    await store.run(async () => state([group("Neu", ["n"])]));
    release(state([group("Alt", ["o"])]));
    await first;
    expect(store.getView().state?.list[0].name).toBe("Neu");
  });

  it("works without storage", async () => {
    const broken = new Memory();
    broken.setItem(STATE_KEY, "{kaputt");
    broken.setItem = () => {
      throw new Error("voll");
    };
    const store = new EinkaufStore(fakeApi(), broken);
    expect(store.getView().state).toBeNull();
    await store.refresh();
    expect(store.getView().state?.list).toHaveLength(1);
  });

  it("retries on return, when the network comes back and regularly", async () => {
    vi.useFakeTimers();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", new EventTarget());
    const api = fakeApi();
    const store = new EinkaufStore(api, new Memory());
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const stop = store.start();
    await vi.waitFor(() => expect(api.state).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(api.state).toHaveBeenCalledTimes(3));
    // Online und nichts offen: kein Versuch im Takt
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(api.state).toHaveBeenCalledTimes(3);
    vi.mocked(api.state).mockRejectedValueOnce(new OfflineError());
    await store.refresh();
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(api.state).toHaveBeenCalledTimes(5);
    expect(listener).toHaveBeenCalled();
    stop();
    unsubscribe();
    window.dispatchEvent(new Event("online"));
    expect(api.state).toHaveBeenCalledTimes(5);
  });
});
