import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accessToken, AUTH_ORIGIN, handleRedirect, login, logout, userEmail } from "./auth";

const config = { region: "eu-central-1", userPoolClientId: "client" };

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

let store: MemoryStorage;
let assign: ReturnType<typeof vi.fn>;
let replaceState: ReturnType<typeof vi.fn>;

function setUrl(href: string) {
  const url = new URL(href);
  vi.stubGlobal("window", {
    localStorage: store,
    location: { href, origin: url.origin, assign },
    history: { replaceState },
  });
}

const idToken = (payload: object) => `h.${btoa(JSON.stringify(payload))}.s`;

function tokenResponse(extra: object = {}) {
  return { ok: true, status: 200, json: async () => ({ access_token: "a", id_token: idToken({ email: "d@x" }), expires_in: 3600, ...extra }) };
}

describe("auth", () => {
  beforeEach(() => {
    store = new MemoryStorage();
    assign = vi.fn();
    replaceState = vi.fn();
    setUrl("https://app.example/");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts PKCE login", async () => {
    await login(config);
    const target = new URL(assign.mock.calls[0][0]);
    expect(target.origin).toBe(AUTH_ORIGIN);
    expect(target.searchParams.get("client_id")).toBe("client");
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("redirect_uri")).toBe("https://app.example/");
    expect(store.getItem("hh.pkce")).toBeTruthy();
  });

  it("exchanges code and stores tokens", async () => {
    setUrl("https://app.example/?code=abc");
    store.setItem("hh.pkce", "verifier");
    const fetch = vi.fn(async () => tokenResponse({ refresh_token: "r" }));
    vi.stubGlobal("fetch", fetch);
    await handleRedirect(config);
    expect(replaceState).toHaveBeenCalled();
    const body = (fetch.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body;
    expect(body.get("code_verifier")).toBe("verifier");
    expect(await accessToken(config)).toBe("a");
    expect(userEmail()).toBe("d@x");
  });

  it("restarts login once when the code exchange fails", async () => {
    setUrl("https://app.example/?code=stale");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) })));
    await handleRedirect(config);
    expect(assign).toHaveBeenCalledTimes(1);
    setUrl("https://app.example/?code=stale2");
    await expect(handleRedirect(config)).rejects.toThrow("Login fehlgeschlagen (400: invalid_grant)");
  });

  it("does nothing without code", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await handleRedirect(config);
    expect(fetch).not.toHaveBeenCalled();
    expect(await accessToken(config)).toBeNull();
    expect(userEmail()).toBeNull();
  });

  it("refreshes expired tokens", async () => {
    store.setItem("hh.tokens", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: 0 }));
    vi.stubGlobal("fetch", vi.fn(async () => tokenResponse({ access_token: "new" })));
    expect(await accessToken(config)).toBe("new");
    expect(JSON.parse(store.getItem("hh.tokens") ?? "{}").refresh_token).toBe("r");
  });

  it("drops tokens when refresh fails or is missing", async () => {
    store.setItem("hh.tokens", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: 0 }));
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400 })));
    expect(await accessToken(config)).toBeNull();
    expect(store.getItem("hh.tokens")).toBeNull();
    store.setItem("hh.tokens", JSON.stringify({ access_token: "old", id_token: "x", expires_at: 0 }));
    expect(await accessToken(config)).toBeNull();
  });

  it("handles broken token json and id token", async () => {
    store.setItem("hh.tokens", "{broken");
    expect(await accessToken(config)).toBeNull();
    store.setItem("hh.tokens", JSON.stringify({ access_token: "a", id_token: "nope", expires_at: Date.now() + 3_600_000 }));
    expect(userEmail()).toBeNull();
  });

  it("logs out", () => {
    store.setItem("hh.tokens", "{}");
    logout(config);
    expect(store.getItem("hh.tokens")).toBeNull();
    expect(assign.mock.calls[0][0]).toContain(`${AUTH_ORIGIN}/logout?`);
  });
});
