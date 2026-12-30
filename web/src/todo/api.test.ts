import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, errorText, OfflineError, TodoApi } from "./api";

vi.mock("../auth", () => ({
  AuthError: class AuthError extends Error {},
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

  it("Retro: Stand, Abstand, Antworten und Gespräch", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.retro();
    await api.retroWochen(6);
    await api.retroAntworten(1, {} as never, true);
    await api.retroGespraech(1, {} as never, false);
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/retro", "GET"],
      ["/api/todo/user/7/retro", "PUT"],
      ["/api/todo/user/7/retro/antworten", "PUT"],
      ["/api/todo/user/7/retro/gespraech", "PUT"],
    ]);
    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toEqual({ nr: 1, antworten: {}, fertig: true });
  });

  it("sends actions and task changes", async () => {
    const fetch = mockFetch({ status: 200 }, { status: 200 }, { status: 204 });
    const api = new TodoApi(config, () => "david");
    await api.action("done", "a", "0123456789abcdef0123456789abcdef");
    await api.action("not-today", "b", "0123456789abcdef0123456789abcdef");
    await api.putTask("c", { subtasks: [] });
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/task/a/done", "PATCH"],
      ["/api/todo/user/7/task/b/today", "PATCH"],
      ["/api/todo/user/7/task/c", "PUT"],
    ]);
    expect(JSON.parse(String((fetch.mock.calls[1][1] as RequestInit).body))).toEqual({ op: "0123456789abcdef0123456789abcdef" });
    expect(JSON.parse(String((fetch.mock.calls[2][1] as RequestInit).body))).toEqual({ op: "0123456789abcdef0123456789abcdef", today: 0 });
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
    expect(api.sendOnClose("done", "a", "0123456789abcdef0123456789abcdef")).toBe(false);
    await api.today();
    expect(api.sendOnClose("to-today", "a", "0123456789abcdef0123456789abcdef")).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith("/api/todo/user/7/task/a/today", {
      method: "PATCH",
      keepalive: true,
      headers: { authorization: "Bearer id", "content-type": "application/json" },
      body: JSON.stringify({ op: "0123456789abcdef0123456789abcdef", today: 1 }),
    });
    vi.mocked(auth.storedIdToken).mockReturnValue(null);
    expect(api.sendOnClose("done", "a", "0123456789abcdef0123456789abcdef")).toBe(false);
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

  it("reports a missing connection as offline, also when the token cannot be refreshed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Load failed"))));
    store.setItem("quarto.todo.user", JSON.stringify({ name: "david", id: "7" }));
    const api = new TodoApi(config, () => "david");
    await expect(api.today()).rejects.toBeInstanceOf(OfflineError);
    vi.mocked(auth.idToken).mockRejectedValueOnce(new TypeError("Load failed"));
    await expect(api.today()).rejects.toBeInstanceOf(OfflineError);
    vi.mocked(auth.idToken).mockRejectedValueOnce(new auth.AuthError("abgelehnt"));
    await expect(api.today()).rejects.toThrow("abgelehnt");
  });

  it("only puts plain ids into paths", async () => {
    store.setItem("quarto.todo.user", JSON.stringify({ name: "david", id: "../admin" }));
    const fetch = mockFetch({ status: 200, body: [] });
    const api = new TodoApi(config, () => "david");
    await api.today();
    expect(fetch.mock.calls[1][0]).toBe("/api/todo/user/7/tasks/today?kontext=alle");
    await expect(api.action("done", "a/../b", "0123456789abcdef0123456789abcdef")).rejects.toThrow("Ungültige ID");
    expect(api.sendOnClose("done", "a?x", "0123456789abcdef0123456789abcdef")).toBe(false);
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

  it("reads and saves Glücksmomente", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.glueck();
    await api.saveGlueck("2026-12-28", { text: "Kuss" });
    await expect(api.saveGlueck("../x", { stufe: 1 })).rejects.toThrow("Ungültige ID");
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/gluecksmomente", "GET"],
      ["/api/todo/user/7/gluecksmomente/2026-12-28", "PUT"],
    ]);
  });

  it("reads, saves and switches off the diary", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.tagebuch();
    await api.saveTagebuch("2026-12-28", { dosis: "0 mg" });
    await api.tagebuchAus(true);
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/tagebuch", "GET"],
      ["/api/todo/user/7/tagebuch/2026-12-28", "PUT"],
      ["/api/todo/user/7/tagebuch", "PUT"],
    ]);
  });

  it("reads open orders and answers one", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.bestellungen();
    await api.bestellungAntwort("b1", "zurueck");
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/bestellungen", "GET"],
      ["/api/todo/user/7/bestellungen/b1", "PUT"],
    ]);
  });

  it("reads, saves and changes the second diary", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.bauch();
    await api.saveBauch("2026-12-28", { krank: "nein" });
    await api.changeBauch({ plan: "" });
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/bauchtagebuch", "GET"],
      ["/api/todo/user/7/bauchtagebuch/2026-12-28", "PUT"],
      ["/api/todo/user/7/bauchtagebuch", "PUT"],
    ]);
  });

  it("reads and saves the plan for tomorrow", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.plan();
    await api.savePlan("2026-12-29", ["a"]);
    await api.termine();
    await api.termine("heute");
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/morgen", "GET"],
      ["/api/todo/user/7/morgen", "PUT"],
      ["/api/todo/user/7/morgen/termine", "GET"],
      ["/api/todo/user/7/morgen/termine?tag=heute", "GET"],
    ]);
  });

  it("setzt und beendet Auszeiten", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.setAuszeit({ travel: null, zuhause: { a: true } });
    const [, init] = fetch.mock.calls.find(([url]) => String(url).endsWith("/user/7/auszeit")) as unknown as [string, RequestInit];
    expect([init.method, JSON.parse(String(init.body))]).toEqual(["PUT", { travel: null, zuhause: { a: true } }]);
  });

  it("talks to Konto, Aufbruch and Kino & TV", async () => {
    const fetch = mockFetch();
    const api = new TodoApi(config, () => "david");
    await api.putProfile({ dailyLimit: 30, maxLimit: 60 });
    await api.pushSettings();
    await api.putPushSettings({ todo: true, einkauf: true, freizeit: false, morgens: "07:30", name: "Judith" });
    await api.redistribute();
    await api.planta("connect", "abc");
    await api.planta("sync");
    await api.planta("disconnect");
    await api.quickKey();
    await api.aufbruchData();
    await api.saveAufbruch({ date: "2026-12-04", arrival: "09:00", steps: [] });
    await api.saveAufbruch(null);
    await api.media();
    await api.searchMedia("Dune 2");
    await api.seasons(42);
    await api.addMedia("tv", 42, 2);
    await api.updateMedia("tv-42-s2", { rating: 3, year: 2026 });
    await api.toggleWatched("tv-42-s2");
    await api.deleteMedia("tv-42-s2");
    expect(calls(fetch).slice(1)).toEqual([
      ["/api/todo/user/7/profile", "PUT"],
      ["/api/todo/user/7/push/settings", "GET"],
      ["/api/todo/user/7/push/settings", "PUT"],
      ["/api/todo/user/7/redistribute", "POST"],
      ["/api/todo/user/7/planta", "POST"],
      ["/api/todo/user/7/planta/sync", "POST"],
      ["/api/todo/user/7/planta", "DELETE"],
      ["/api/todo/user/7/quick-key", "POST"],
      ["/api/todo/user/7/aufbruch", "GET"],
      ["/api/todo/user/7/aufbruch", "PUT"],
      ["/api/todo/user/7/aufbruch", "DELETE"],
      ["/api/todo/user/7/media", "GET"],
      ["/api/todo/media/search?q=Dune%202", "GET"],
      ["/api/todo/media/tv/42/seasons", "GET"],
      ["/api/todo/user/7/media", "POST"],
      ["/api/todo/user/7/media/tv-42-s2", "PUT"],
      ["/api/todo/user/7/media/tv-42-s2/watched", "PATCH"],
      ["/api/todo/user/7/media/tv-42-s2", "DELETE"],
    ]);
  });

  it("passes the server message on", async () => {
    mockFetch({ status: 400, body: { message: "Urlaub braucht Start- und Enddatum" } }, { status: 500, body: "kaputt" }, { status: 502 });
    const api = new TodoApi(config, () => "david");
    const err = await api.profile().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(errorText(err, "Fehler")).toBe("Urlaub braucht Start- und Enddatum");
    expect(errorText(await api.profile().catch((e: unknown) => e), "Fehler")).toBe("Fehler");
    expect(errorText(await api.profile().catch((e: unknown) => e), "Fehler")).toBe("Fehler");
    expect(errorText(new Error("x"), "Fehler")).toBe("Fehler");
  });

  it("handles push subscriptions", async () => {
    const fetch = mockFetch({ status: 200, body: { publicKey: "k" } });
    const api = new TodoApi(config, () => "david");
    expect(await api.pushKey()).toEqual({ publicKey: "k" });
    await api.subscribePush({ endpoint: "e" });
    await api.unsubscribePush("e");
    await api.testPush();
    // Der Schlüssel braucht keinen Nutzer, deshalb kommt die Nutzer-Abfrage erst danach
    expect(calls(fetch)[0]).toEqual(["/api/todo/push/key", "GET"]);
    expect(calls(fetch).slice(2)).toEqual([
      ["/api/todo/user/7/push", "POST"],
      ["/api/todo/user/7/push", "DELETE"],
      ["/api/todo/user/7/push/test", "POST"],
    ]);
    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toEqual({ endpoint: "e" });
  });
});
