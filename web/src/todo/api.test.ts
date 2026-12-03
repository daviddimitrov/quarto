import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, TodoApi } from "./api";

vi.mock("../auth", () => ({
  idToken: vi.fn(async () => "id"),
  storedIdToken: vi.fn(() => "id"),
  logout: vi.fn(),
}));

import * as auth from "../auth";

const config = { region: "eu-central-1", userPoolClientId: "c" };

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

type Reply = { status: number; body?: unknown };

function mockFetch(...replies: Reply[]) {
  const queue = [...replies];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    void init;
    if (url.startsWith("/api/todo/user?")) return { ok: true, status: 200, text: async () => JSON.stringify({ id: 7 }) };
    const r = queue.shift() ?? { status: 200, body: [] };
    return { ok: r.status < 400, status: r.status, text: async () => (r.body === undefined ? "" : JSON.stringify(r.body)) };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const calls = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls.map((c) => [c[0], c[1]?.method]);

describe("TodoApi", () => {
  let store: MemoryStorage;

  beforeEach(() => {
    store = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: store });
    vi.mocked(auth.idToken).mockResolvedValue("id");
    vi.mocked(auth.storedIdToken).mockReturnValue("id");
    vi.mocked(auth.logout).mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("looks up the user id once and reads today, done and profile", async () => {
    const fetch = mockFetch({ status: 200, body: [{ id: "1", name: "Küche" }] }, { status: 200, body: [] }, { status: 200, body: {} });
    const api = new TodoApi(config, () => "David");
    expect(await api.today()).toEqual([{ id: "1", name: "Küche" }]);
    await api.done();
    await api.profile();
    expect(calls(fetch)).toEqual([
      ["/api/todo/user?user_name=David", "GET"],
      ["/api/todo/user/7/tasks/today?kontext=alle", "GET"],
      ["/api/todo/user/7/tasks/done", "GET"],
      ["/api/todo/user/7/profile", "GET"],
    ]);
    expect(fetch.mock.calls[1][1]?.headers).toEqual({ authorization: "Bearer id" });
    expect(JSON.parse(store.getItem("quarto.todo.user") ?? "{}")).toEqual({ name: "David", id: "7" });
  });

  it("reuses the saved user id for the same name only", async () => {
    store.setItem("quarto.todo.user", JSON.stringify({ name: "David", id: "9" }));
    const fetch = mockFetch({ status: 200, body: [] });
    await new TodoApi(config, () => "David").today();
    expect(fetch.mock.calls[0][0]).toBe("/api/todo/user/9/tasks/today?kontext=alle");

    store.setItem("quarto.todo.user", "{kaputt");
    const again = mockFetch({ status: 200, body: [] });
    await new TodoApi(config, () => null).today();
    expect(again.mock.calls[0][0]).toBe("/api/todo/user?user_name=");
  });

  it("sends actions and task changes", async () => {
    const fetch = mockFetch({ status: 200 }, { status: 200 }, { status: 204 });
    const api = new TodoApi(config, () => "david");
    await api.action("done", "a");
    await api.action("not-today", "b");
    await api.putTask("c", { subtasks: [] });
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/task/a/done", "PATCH"],
      ["/api/todo/user/7/task/b/today", "PATCH"],
      ["/api/todo/user/7/task/c", "PUT"],
    ]);
    const put = fetch.mock.calls[3][1] as RequestInit;
    expect(put.body).toBe('{"subtasks":[]}');
    expect(put.headers).toMatchObject({ "content-type": "application/json" });
  });

  it("retries once with a fresh token, then logs out", async () => {
    mockFetch({ status: 401 }, { status: 200, body: [] });
    const api = new TodoApi(config, () => "david");
    expect(await api.today()).toEqual([]);
    expect(auth.idToken).toHaveBeenLastCalledWith(config, { force: true });

    mockFetch({ status: 401 }, { status: 401 });
    await expect(api.today()).rejects.toBeInstanceOf(ApiError);
    expect(auth.logout).toHaveBeenCalled();
  });

  it("reports server errors and missing logins", async () => {
    mockFetch({ status: 500 });
    const api = new TodoApi(config, () => "david");
    await expect(api.today()).rejects.toThrow("GET /user/7/tasks/today?kontext=alle: 500");

    vi.mocked(auth.idToken).mockResolvedValue(null);
    await expect(new TodoApi(config, () => "x").today()).rejects.toThrow("Nicht angemeldet");
    expect(auth.logout).toHaveBeenCalled();
  });

  it("sends on close with keepalive once the user is known", async () => {
    const fetch = mockFetch({ status: 200, body: [] });
    const api = new TodoApi(config, () => "david");
    expect(api.sendOnClose("done", "a")).toBe(false);
    await api.today();
    expect(api.sendOnClose("tomorrow", "a")).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith("/api/todo/user/7/task/a/tomorrow", {
      method: "PATCH",
      keepalive: true,
      headers: { authorization: "Bearer id" },
    });
    vi.mocked(auth.storedIdToken).mockReturnValue(null);
    expect(api.sendOnClose("done", "a")).toBe(false);
  });

  it("reads Einmalig, evergreens, replacements and the departure plan, creates and deletes", async () => {
    const fetch = mockFetch(
      { status: 200, body: [] },
      { status: 200, body: [{ id: "e", name: "Einkaufen", evergreen: true }, { id: "t", name: "Bad" }] },
      { status: 200, body: [] },
      { status: 200, body: { plan: null } },
      { status: 201, body: { id: "n" } },
      { status: 204 },
      { status: 200, body: [] },
      { status: 200, body: [] },
    );
    const api = new TodoApi(config, () => "david");
    await api.long();
    expect(await api.evergreens()).toEqual([{ id: "e", name: "Einkaufen", evergreen: true }]);
    await api.replacements("b");
    expect(await api.aufbruch()).toEqual({ plan: null });
    await api.createTask({ name: "Keller", longTerm: true });
    await api.deleteTask("x");
    await api.all("arbeit");
    await api.all("privat");
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/tasks/long?kontext=alle", "GET"],
      ["/api/todo/user/7/tasks?kontext=alle", "GET"],
      ["/api/todo/user/7/tasks/replacements?exclude=b", "GET"],
      ["/api/todo/user/7/aufbruch", "GET"],
      ["/api/todo/task", "POST"],
      ["/api/todo/user/7/task/x", "DELETE"],
      ["/api/todo/user/7/tasks?kontext=arbeit", "GET"],
      ["/api/todo/user/7/tasks?kontext=privat", "GET"],
    ]);
    expect(JSON.parse(String(fetch.mock.calls[5][1]?.body))).toEqual({ user_id: "7", name: "Keller", longTerm: true });
  });

  it("only puts plain ids into paths", async () => {
    store.setItem("quarto.todo.user", JSON.stringify({ name: "david", id: "../admin" }));
    const fetch = mockFetch({ status: 200, body: [] });
    const api = new TodoApi(config, () => "david");
    await api.today();
    expect(fetch.mock.calls[1][0]).toBe("/api/todo/user/7/tasks/today?kontext=alle");
    await expect(api.action("done", "a/../b")).rejects.toThrow("Ungültige ID");
    expect(api.sendOnClose("done", "a?x")).toBe(false);
  });

  it("works without storage", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("blockiert");
      },
    });
    mockFetch({ status: 200, body: [] });
    expect(await new TodoApi(config, () => "david").today()).toEqual([]);
  });
});
