import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accountLabel, Api } from "./api";

vi.mock("../auth", () => ({
  accessToken: vi.fn(async () => "tok"),
  logout: vi.fn(),
}));

import * as auth from "../auth";

const config = { region: "eu-central-1", userPoolClientId: "c" };

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("Api", () => {
  beforeEach(() => vi.mocked(auth.accessToken).mockResolvedValue("tok"));
  afterEach(() => vi.unstubAllGlobals());

  it("sends bearer token and parses json", async () => {
    const fetch = mockFetch(200, { month: "2026-11" });
    const result = await new Api(config).close("2026-11");
    expect(result.month).toBe("2026-11");
    expect(fetch).toHaveBeenCalledWith("/api/finanzen/months/2026-11/close", {
      method: "GET",
      headers: { authorization: "Bearer tok", "content-type": "application/json" },
      body: undefined,
    });
  });

  it("serialises bodies for writes", async () => {
    const fetch = mockFetch(200, {});
    const api = new Api(config);
    await api.saveMonth("2026-11", { fun_spent: 1 });
    await api.saveBudget("2026-12", 1, 2);
    await api.checkUp(3, 4);
    await api.saveContract({ id: "x", name: "X", who: "Alle", turnus: 1, amount: 1, kind: "fix" });
    await api.deleteContract("x");
    await api.saveSettings({} as never);
    await api.state();
    await api.history();
    await api.documents();
    await api.overview();
    await api.stats();
    await api.years();
    await api.year(2026);
    await api.saveDebt({ id: "d", person: "X", amount: 1, direction: "we_owe" });
    await api.deleteDebt("d");
    const calls = fetch.mock.calls as unknown as [string, { method: string; body?: string }][];
    expect(calls.map(([url, init]) => `${init.method} ${url.replace("/finanzen", "")}`)).toEqual([
      "PUT /api/months/2026-11",
      "PUT /api/budgets/2026-12",
      "POST /api/check-up",
      "PUT /api/contracts/x",
      "DELETE /api/contracts/x",
      "PUT /api/settings",
      "GET /api/state",
      "GET /api/history",
      "GET /api/documents",
      "GET /api/overview",
      "GET /api/stats",
      "GET /api/years",
      "GET /api/year/2026",
      "PUT /api/debts/d",
      "DELETE /api/debts/d",
    ]);
    expect(JSON.parse(calls[1][1].body ?? "")).toEqual({ life: 1, fun: 2 });
  });

  it("surfaces backend errors", async () => {
    mockFetch(400, { error: "month must be YYYY-MM" });
    await expect(new Api(config).close("x")).rejects.toThrow("month must be YYYY-MM");
    mockFetch(500, {});
    await expect(new Api(config).state()).rejects.toThrow("Fehler (500 bei GET /state)");
    mockFetch(400, { message: "Bad Request" });
    await expect(new Api(config).overview()).rejects.toThrow("Bad Request (400 bei GET /overview)");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 502, json: async () => Promise.reject(new Error("html")) })));
    await expect(new Api(config).state()).rejects.toThrow("Fehler (502 bei GET /state)");
  });

  it("logs out without token or on repeated 401", async () => {
    vi.mocked(auth.accessToken).mockResolvedValueOnce(null);
    await expect(new Api(config).state()).rejects.toThrow("Anmeldung erforderlich");
    mockFetch(401, {});
    await expect(new Api(config).state()).rejects.toThrow("Anmeldung abgelaufen");
    vi.mocked(auth.accessToken).mockResolvedValueOnce("tok").mockResolvedValueOnce(null);
    await expect(new Api(config).state()).rejects.toThrow("Anmeldung abgelaufen");
    expect(auth.logout).toHaveBeenCalledTimes(3);
  });

  it("retries once with a refreshed token after 401", async () => {
    vi.mocked(auth.logout).mockClear();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: 1 }) });
    vi.stubGlobal("fetch", fetch);
    vi.mocked(auth.accessToken).mockResolvedValueOnce("old").mockResolvedValueOnce("new");
    expect(await new Api(config).state()).toEqual({ ok: 1 });
    expect(vi.mocked(auth.accessToken).mock.calls[1][1]).toEqual({ force: true });
    expect((fetch.mock.calls[1][1] as { headers: Record<string, string> }).headers.authorization).toBe("Bearer new");
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it("uploads via presigned url", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ upload_url: "https://s3/put" }) })
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ upload_url: "https://s3/put" }) })
      .mockResolvedValueOnce({ ok: false, status: 403 });
    vi.stubGlobal("fetch", fetch);
    const file = new File(["%PDF"], "nov.pdf", { type: "application/pdf" });
    await new Api(config).upload("2026-11", file);
    expect(fetch.mock.calls[1][0]).toBe("https://s3/put");
    await expect(new Api(config).upload("2026-11", file)).rejects.toThrow("Upload fehlgeschlagen (403)");
  });

  it("labels accounts", () => {
    expect(accountLabel("hohe_kante")).toBe("Hohe Kante");
    expect(accountLabel("neu")).toBe("neu");
  });
});
