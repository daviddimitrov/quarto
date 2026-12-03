import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accessToken, AuthError, forgetOldLogin, idToken, isLoggedIn, login, logout, signOutEverywhere, storedIdToken, userName } from "./auth";

const config = { region: "eu-central-1", userPoolClientId: "client" };

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

let store: MemoryStorage;
let reload: ReturnType<typeof vi.fn>;

const jwt = (payload: object) => `h.${btoa(JSON.stringify(payload))}.s`;

function authResult(extra: object = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      AuthenticationResult: { AccessToken: jwt({ username: "david" }), IdToken: "id", ExpiresIn: 3600, ...extra },
    }),
  };
}

const failure = (status: number, type?: string) => ({
  ok: false,
  status,
  json: async () => (type ? { __type: `com.amazonaws#${type}` } : Promise.reject(new Error("kein JSON"))),
});

function saved() {
  return JSON.parse(store.getItem("quarto.auth") ?? "null");
}

describe("auth", () => {
  beforeEach(() => {
    store = new MemoryStorage();
    reload = vi.fn();
    vi.stubGlobal("window", { localStorage: store, location: { reload } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("logs in with name and password against cognito", async () => {
    const fetch = vi.fn(async () => authResult({ RefreshToken: "r" }));
    vi.stubGlobal("fetch", fetch);
    await login(config, " David ", "geheim");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe("https://cognito-idp.eu-central-1.amazonaws.com/");
    expect(init.headers["x-amz-target"]).toBe("AWSCognitoIdentityProviderService.InitiateAuth");
    expect(JSON.parse(init.body)).toEqual({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: "client",
      AuthParameters: { USERNAME: "David", PASSWORD: "geheim" },
    });
    expect(saved().refresh_token).toBe("r");
    expect(isLoggedIn()).toBe(true);
    expect(userName()).toBe("david");
    expect(await accessToken(config)).toBe(saved().access_token);
  });

  it("explains failed logins", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => failure(400, "NotAuthorizedException")));
    await expect(login(config, "x", "y")).rejects.toThrow("Name oder Passwort falsch");
    vi.stubGlobal("fetch", vi.fn(async () => failure(500)));
    await expect(login(config, "x", "y")).rejects.toThrow("Anmeldung fehlgeschlagen (500)");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ __type: "InvalidParameterException", message: "flow not enabled" }) })));
    await expect(login(config, "x", "y")).rejects.toThrow("Anmeldung fehlgeschlagen (400, InvalidParameterException: flow not enabled)");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ChallengeName: "NEW_PASSWORD_REQUIRED" }) })));
    await expect(login(config, "x", "y")).rejects.toBeInstanceOf(AuthError);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
    await expect(login(config, "x", "y")).rejects.toThrow("(unbekannt)");
    expect(isLoggedIn()).toBe(false);
  });

  it("refreshes shortly before expiry and keeps the refresh token", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: Date.now() + 60_000 }));
    const fetch = vi.fn(async () => authResult({ AccessToken: "new" }));
    vi.stubGlobal("fetch", fetch);
    const [a, b] = await Promise.all([accessToken(config), accessToken(config)]);
    expect([a, b]).toEqual(["new", "new"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body).toMatchObject({ AuthFlow: "REFRESH_TOKEN_AUTH", AuthParameters: { REFRESH_TOKEN: "r" } });
    expect(saved().refresh_token).toBe("r");
  });

  it("forces a refresh on request", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
    vi.stubGlobal("fetch", vi.fn(async () => authResult({ AccessToken: "new" })));
    expect(await accessToken(config)).toBe("old");
    expect(await accessToken(config, { force: true })).toBe("new");
  });

  it("logs out when cognito rejects the refresh token", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: 0 }));
    vi.stubGlobal("fetch", vi.fn(async () => failure(400, "NotAuthorizedException")));
    expect(await accessToken(config)).toBeNull();
    expect(isLoggedIn()).toBe(false);
  });

  it("keeps the login on network errors", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: 0 }));
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await expect(accessToken(config)).rejects.toThrow("offline");
    expect(isLoggedIn()).toBe(true);
  });

  it("drops tokens without refresh token, handles broken data", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", expires_at: 0 }));
    expect(await accessToken(config)).toBeNull();
    expect(isLoggedIn()).toBe(false);
    expect(await accessToken(config)).toBeNull();
    expect(userName()).toBeNull();
    store.setItem("quarto.auth", "{broken");
    expect(await accessToken(config)).toBeNull();
    store.setItem("quarto.auth", JSON.stringify({ access_token: "nope", id_token: "x", expires_at: Date.now() + 3_600_000 }));
    expect(userName()).toBeNull();
  });

  it("hands out the id token for the to-do api", async () => {
    expect(await idToken(config)).toBeNull();
    expect(storedIdToken()).toBeNull();
    store.setItem("quarto.auth", JSON.stringify({ access_token: "a", id_token: "id-1", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
    expect(await idToken(config)).toBe("id-1");
    expect(storedIdToken()).toBe("id-1");
  });

  it("logs out and forgets the old hosted-ui login", () => {
    store.setItem("quarto.auth", "{}");
    store.setItem("hh.tokens", "{}");
    store.setItem("hh.pkce", "v");
    forgetOldLogin();
    expect(store.getItem("hh.tokens")).toBeNull();
    expect(store.getItem("hh.pkce")).toBeNull();
    logout();
    expect(isLoggedIn()).toBe(false);
    expect(reload).toHaveBeenCalled();
  });

  it("only talks to known cognito endpoints", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(login({ ...config, region: "evil.example/x" }, "x", "y")).rejects.toThrow("Unbekannte Region");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("works without storage", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("blockiert");
      },
      location: { reload },
    });
    vi.stubGlobal("fetch", vi.fn(async () => authResult()));
    await login(config, "x", "y");
    expect(isLoggedIn()).toBe(false);
  });

  it("signs out everywhere with a fresh access token, then logs out here", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
    const fetch = vi.fn(async () => authResult());
    vi.stubGlobal("fetch", fetch);
    await signOutEverywhere(config);
    const targets = (fetch.mock.calls as unknown as [string, { headers: Record<string, string>; body: string }][]).map(([, init]) => init.headers["x-amz-target"]);
    expect(targets).toEqual(["AWSCognitoIdentityProviderService.InitiateAuth", "AWSCognitoIdentityProviderService.GlobalSignOut"]);
    const body = JSON.parse((fetch.mock.calls[1] as unknown as [string, { body: string }])[1].body);
    expect(body.AccessToken).toContain("h.");
    expect(isLoggedIn()).toBe(false);
    expect(reload).toHaveBeenCalled();
  });

  it("keeps the login when signing out everywhere fails", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(authResult()).mockResolvedValueOnce(failure(500)));
    await expect(signOutEverywhere(config)).rejects.toBeInstanceOf(AuthError);
    expect(isLoggedIn()).toBe(true);
  });
});
