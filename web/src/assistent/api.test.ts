import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssistentApi, AssistentError } from "./api";

vi.mock("../auth", () => ({
  idToken: vi.fn(async () => "tok"),
  logout: vi.fn(),
}));

import * as auth from "../auth";

const config = { region: "eu-central-1", userPoolClientId: "c" };
const PLAN = { antwort: "Ok.", aktionen: [], budget: { verbraucht: 0, grenze: 1 } };

function mockFetch(...responses: [number, unknown][]) {
  const fn = vi.fn();
  for (const [status, body] of responses) fn.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("AssistentApi", () => {
  beforeEach(() => vi.mocked(auth.idToken).mockResolvedValue("tok"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("schickt Satz und Kontext mit ID-Token", async () => {
    const fetch = mockFetch([200, PLAN]);
    expect(await new AssistentApi(config).plan("Milch", { aufgaben: { heute: [] } })).toEqual(PLAN);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/assistent/plan");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual({ text: "Milch", aufgaben: { heute: [] } });
  });

  it("schickt eine Aufnahme statt Text", async () => {
    const fetch = mockFetch([200, { ...PLAN, text: "Milch" }]);
    expect((await new AssistentApi(config).plan({ audio: "AQD/" }, { aufgaben: {} })).text).toBe("Milch");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ audio: "AQD/", aufgaben: {} });
  });

  it("zeigt die Meldung des Servers", async () => {
    mockFetch([429, { error: "Budget aufgebraucht" }]);
    await expect(new AssistentApi(config).plan("x", {})).rejects.toThrow("Budget aufgebraucht");
    mockFetch([500, {}]);
    await expect(new AssistentApi(config).plan("x", {})).rejects.toThrow("Das hat nicht geklappt (500).");
  });

  it("erneuert das Token einmal, dann Abmeldung", async () => {
    const fetch = mockFetch([401, {}], [200, PLAN]);
    expect(await new AssistentApi(config).plan("x", {})).toEqual(PLAN);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(auth.idToken).toHaveBeenLastCalledWith(config, { force: true });

    mockFetch([401, {}], [401, {}]);
    await expect(new AssistentApi(config).plan("x", {})).rejects.toThrow("Anmeldung abgelaufen");
    expect(auth.logout).toHaveBeenCalled();
  });

  it("ohne Anmeldung oder Netz", async () => {
    vi.mocked(auth.idToken).mockResolvedValue(null);
    await expect(new AssistentApi(config).plan("x", {})).rejects.toThrow("Anmeldung erforderlich");
    vi.mocked(auth.idToken).mockResolvedValue("tok");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(new AssistentApi(config).plan("x", {})).rejects.toBeInstanceOf(AssistentError);
  });
});
