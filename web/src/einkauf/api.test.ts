import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EinkaufApi, OfflineError } from "./api";

vi.mock("../auth", () => ({
  accessToken: vi.fn(async () => "tok"),
  logout: vi.fn(),
}));

import * as auth from "../auth";

const config = { region: "eu-central-1", userPoolClientId: "c" };

function mockFetch(...responses: [number, unknown][]) {
  const fn = vi.fn();
  for (const [status, body] of responses) fn.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const sent = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map(([url, init]) => [init.method, url, init.body === undefined ? undefined : JSON.parse(init.body)]);

describe("EinkaufApi", () => {
  beforeEach(() => vi.mocked(auth.accessToken).mockResolvedValue("tok"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("calls every route with token and body", async () => {
    const fetch = mockFetch(...Array.from({ length: 17 }, () => [200, { list: [] }] as [number, unknown]));
    const api = new EinkaufApi(config);
    const item = { name: "Eier", qty: 3, unit: "Stück" };
    expect(await api.state()).toEqual({ list: [] });
    await api.addLine(item);
    await api.checkLines(["a"], true);
    await api.editLine("a", 2, "g");
    await api.deleteLine("a");
    await api.adjustLines(["a", "b"], 200, "g");
    await api.finish();
    await api.addStaple("haushalt", item);
    await api.editStaple("s", "lebensmittel", item);
    await api.deleteStaple("s");
    await api.toggleStaple("s");
    const recipe = { name: "Rührei", ingredients: [] };
    await api.addRecipe(recipe);
    await api.addRecipe(recipe, "x1");
    await api.editRecipe("r", recipe);
    await api.deleteRecipe("r");
    await api.activateMeal("r");
    await api.deactivateMeal("m");
    expect(sent(fetch)).toEqual([
      ["GET", "/api/einkauf/state", undefined],
      ["POST", "/api/einkauf/lines", item],
      ["PATCH", "/api/einkauf/lines", { ids: ["a"], done: true }],
      ["PATCH", "/api/einkauf/lines/a", { qty: 2, unit: "g" }],
      ["DELETE", "/api/einkauf/lines/a", undefined],
      ["POST", "/api/einkauf/lines/adjust", { ids: ["a", "b"], qty: 200, unit: "g" }],
      ["POST", "/api/einkauf/finish", undefined],
      ["POST", "/api/einkauf/staples", { list: "haushalt", ...item }],
      ["PUT", "/api/einkauf/staples/s", { list: "lebensmittel", ...item }],
      ["DELETE", "/api/einkauf/staples/s", undefined],
      ["POST", "/api/einkauf/staples/s/toggle", undefined],
      ["POST", "/api/einkauf/recipes", recipe],
      ["POST", "/api/einkauf/recipes", { id: "x1", ...recipe }],
      ["PUT", "/api/einkauf/recipes/r", recipe],
      ["DELETE", "/api/einkauf/recipes/r", undefined],
      ["POST", "/api/einkauf/meals", { recipe: "r" }],
      ["DELETE", "/api/einkauf/meals/m", undefined],
    ]);
    expect(fetch.mock.calls[0][1].headers.authorization).toBe("Bearer tok");
  });

  it("sends offline ids and targets", async () => {
    const fetch = mockFetch([200, {}], [200, {}], [200, {}], [200, {}]);
    const api = new EinkaufApi(config);
    await api.addLine({ name: "Brot", qty: null, unit: "" }, "abc");
    await api.finish(["a"]);
    await api.toggleStaple("s", false);
    await api.toggleStaple("s", true, "l");
    expect(sent(fetch)).toEqual([
      ["POST", "/api/einkauf/lines", { id: "abc", name: "Brot", qty: null, unit: "" }],
      ["POST", "/api/einkauf/finish", { ids: ["a"] }],
      ["POST", "/api/einkauf/staples/s/toggle", { open: false }],
      ["POST", "/api/einkauf/staples/s/toggle", { open: true, line: "l" }],
    ]);
  });

  it("saves stores", async () => {
    const fetch = mockFetch([200, {}], [200, {}], [200, {}]);
    const api = new EinkaufApi(config);
    await api.saveStore({ id: "x", name: "Hofladen" });
    await api.deleteStore("x");
    await api.saveItemStores([{ name: "Eier", stores: ["", "x"] }]);
    expect(sent(fetch)).toEqual([
      ["POST", "/api/einkauf/stores", { id: "x", name: "Hofladen" }],
      ["DELETE", "/api/einkauf/stores/x", undefined],
      ["PUT", "/api/einkauf/item-stores", { items: [{ name: "Eier", stores: ["", "x"] }] }],
    ]);
  });

  it("reports missing network as offline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Load failed"))));
    await expect(new EinkaufApi(config).state()).rejects.toBeInstanceOf(OfflineError);
    vi.mocked(auth.accessToken).mockRejectedValueOnce(new TypeError("Load failed"));
    await expect(new EinkaufApi(config).state()).rejects.toBeInstanceOf(OfflineError);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it("reports server errors", async () => {
    mockFetch([400, { error: "name fehlt" }], [500, { message: "Internal" }]);
    const api = new EinkaufApi(config);
    await expect(api.addLine({ name: "", qty: null, unit: "" })).rejects.toThrow("name fehlt (400)");
    await expect(api.state()).rejects.toThrow("Internal (500)");
  });

  it("falls back when the body is not json", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 502, json: async () => Promise.reject(new Error("x")) })));
    await expect(new EinkaufApi(config).state()).rejects.toThrow("Fehler (502)");
  });

  it("refreshes the token once on 401", async () => {
    const fetch = mockFetch([401, {}], [200, { list: [] }]);
    vi.mocked(auth.accessToken).mockResolvedValueOnce("old").mockResolvedValueOnce("new");
    await new EinkaufApi(config).state();
    expect(fetch.mock.calls[1][1].headers.authorization).toBe("Bearer new");
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it("logs out when the refresh fails", async () => {
    mockFetch([401, {}], [401, {}]);
    await expect(new EinkaufApi(config).state()).rejects.toThrow("Anmeldung abgelaufen");
    expect(auth.logout).toHaveBeenCalled();
  });

  it("logs out without a token", async () => {
    vi.mocked(auth.accessToken).mockResolvedValue(null);
    await expect(new EinkaufApi(config).state()).rejects.toThrow("Anmeldung erforderlich");
    expect(auth.logout).toHaveBeenCalled();
  });
});
