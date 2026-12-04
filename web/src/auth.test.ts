import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  accessToken,
  AuthError,
  confirmLoginCode,
  confirmLoginSetup,
  finishAuthenticatorSetup,
  forgetOldLogin,
  hasAuthenticator,
  idToken,
  isLoggedIn,
  login,
  logout,
  otpauthUrl,
  setNewPassword,
  signOutEverywhere,
  startAuthenticatorSetup,
  storedIdToken,
  userGroups,
  userName,
} from "./auth";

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

  it("reads the roles (Cognito groups) from the ID token", async () => {
    expect(userGroups()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => authResult({ IdToken: jwt({ "cognito:groups": ["familie"] }) })));
    await login(config, "judith", "geheim");
    expect(userGroups()).toEqual(["familie"]);
    vi.stubGlobal("fetch", vi.fn(async () => authResult({ IdToken: jwt({ sub: "x" }) })));
    await login(config, "david", "geheim");
    expect(userGroups()).toEqual([]);
  });

  it("explains failed logins", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => failure(400, "NotAuthorizedException")));
    await expect(login(config, "x", "y")).rejects.toThrow("Name oder Passwort falsch");
    vi.stubGlobal("fetch", vi.fn(async () => failure(500)));
    await expect(login(config, "x", "y")).rejects.toThrow("Anmeldung fehlgeschlagen (500)");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ __type: "InvalidParameterException", message: "flow not enabled" }) })));
    await expect(login(config, "x", "y")).rejects.toThrow("Anmeldung fehlgeschlagen (400, InvalidParameterException: flow not enabled)");
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ChallengeName: "SMS_MFA" }) })));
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
    // Einmal Cognito, dazu der Versuch, den Token ins Cookie umzuziehen (hier ohne 204, also bleibt er)
    const calls = fetch.mock.calls as unknown as [string, { body: string }][];
    expect(calls.filter(([url]) => url.startsWith("https://cognito"))).toHaveLength(1);
    const body = JSON.parse(calls[0][1].body);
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
    const calls = (fetch.mock.calls as unknown as [string, { headers: Record<string, string>; body: string }][]).filter(([url]) => url.startsWith("https://cognito"));
    expect(calls.map(([, init]) => init.headers["x-amz-target"])).toEqual(["AWSCognitoIdentityProviderService.InitiateAuth", "AWSCognitoIdentityProviderService.GlobalSignOut"]);
    const body = JSON.parse(calls[1][1].body);
    expect(body.AccessToken).toContain("h.");
    expect(isLoggedIn()).toBe(false);
    expect(reload).toHaveBeenCalled();
  });

  it("keeps the login when signing out everywhere fails", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
    const cognitoAnswers = [authResult(), failure(500)];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.startsWith("https://cognito") ? cognitoAnswers.shift() : failure(503))),
    );
    await expect(signOutEverywhere(config)).rejects.toBeInstanceOf(AuthError);
    expect(isLoggedIn()).toBe(true);
  });

  describe("Zwei-Faktor", () => {
    const ok = (body: object) => ({ ok: true, status: 200, json: async () => body });
    type Call = [string, { headers: Record<string, string>; body: string }];
    const sent = (fetch: ReturnType<typeof vi.fn>) =>
      (fetch.mock.calls as unknown as Call[]).filter(([url]) => url.startsWith("https://cognito")).map(([, init]) => ({
        target: init.headers["x-amz-target"].split(".").pop(),
        body: JSON.parse(init.body),
      }));

    it("asks for the authenticator code after the password", async () => {
      const fetch = vi.fn().mockResolvedValueOnce(ok({ ChallengeName: "SOFTWARE_TOKEN_MFA", Session: "s1" })).mockResolvedValueOnce(authResult({ RefreshToken: "r" }));
      vi.stubGlobal("fetch", fetch);
      const step = await login(config, " david ", "pw");
      expect(step).toEqual({ kind: "code", username: "david", session: "s1" });
      expect(isLoggedIn()).toBe(false);
      if (step.kind !== "code") throw new Error("Code erwartet");
      expect(await confirmLoginCode(config, step, " 123 456 ")).toEqual({ kind: "done" });
      expect(sent(fetch)[1]).toEqual({
        target: "RespondToAuthChallenge",
        body: { ChallengeName: "SOFTWARE_TOKEN_MFA", ClientId: "client", Session: "s1", ChallengeResponses: { USERNAME: "david", SOFTWARE_TOKEN_MFA_CODE: "123456" } },
      });
      expect(saved().refresh_token).toBe("r");
    });

    it("rejects malformed codes before asking cognito and explains an expired session", async () => {
      const fetch = vi.fn(async () => failure(400, "NotAuthorizedException"));
      vi.stubGlobal("fetch", fetch);
      await expect(confirmLoginCode(config, { username: "d", session: "s" }, "12345")).rejects.toThrow("6 Ziffern");
      expect(fetch).not.toHaveBeenCalled();
      await expect(confirmLoginCode(config, { username: "d", session: "s" }, "123456")).rejects.toThrow("Zu lange gewartet");
      vi.stubGlobal("fetch", vi.fn(async () => failure(400, "CodeMismatchException")));
      await expect(confirmLoginCode(config, { username: "d", session: "s" }, "123456")).rejects.toThrow("Code stimmt nicht");
    });

    it("sets the authenticator up during login", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(ok({ ChallengeName: "MFA_SETUP", Session: "s1" }))
        .mockResolvedValueOnce(ok({ SecretCode: "ABCDEFGH", Session: "s2" }))
        .mockResolvedValueOnce(ok({ Status: "SUCCESS", Session: "s3" }))
        .mockResolvedValueOnce(authResult());
      vi.stubGlobal("fetch", fetch);
      const step = await login(config, "david", "pw");
      expect(step).toEqual({ kind: "setup", username: "david", session: "s2", secret: "ABCDEFGH" });
      if (step.kind !== "setup") throw new Error("Einrichtung erwartet");
      expect(await confirmLoginSetup(config, step, "654321")).toEqual({ kind: "done" });
      expect(sent(fetch).map((c) => c.target)).toEqual(["InitiateAuth", "AssociateSoftwareToken", "VerifySoftwareToken", "RespondToAuthChallenge"]);
      expect(sent(fetch)[1].body).toEqual({ Session: "s1" });
      expect(sent(fetch)[2].body).toEqual({ Session: "s2", UserCode: "654321", FriendlyDeviceName: "Quarto" });
      expect(sent(fetch)[3].body).toEqual({ ChallengeName: "MFA_SETUP", ClientId: "client", Session: "s3", ChallengeResponses: { USERNAME: "david" } });
      expect(isLoggedIn()).toBe(true);
    });

    it("may ask for a code right after the setup and refuses a failed verification", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(ok({ Status: "SUCCESS" })).mockResolvedValueOnce(ok({ ChallengeName: "SOFTWARE_TOKEN_MFA", Session: "s9" })));
      expect(await confirmLoginSetup(config, { username: "d", session: "s" }, "111111")).toEqual({ kind: "code", username: "d", session: "s9" });
      vi.stubGlobal("fetch", vi.fn(async () => ok({ Status: "ERROR" })));
      await expect(confirmLoginSetup(config, { username: "d", session: "s" }, "111111")).rejects.toThrow("Code stimmt nicht");
      vi.stubGlobal("fetch", vi.fn(async () => ok({ ChallengeName: "SMS_MFA" })));
      await expect(login(config, "d", "p")).rejects.toThrow("SMS_MFA");
    });

    it("asks for an own password on the first login with the invitation", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(ok({ ChallengeName: "NEW_PASSWORD_REQUIRED", Session: "s1" }))
        .mockResolvedValueOnce(ok({ ChallengeName: "MFA_SETUP", Session: "s2" }))
        .mockResolvedValueOnce(ok({ SecretCode: "ABC", Session: "s3" }));
      vi.stubGlobal("fetch", fetch);
      const step = await login(config, "judith", "vorlaeufig");
      expect(step).toEqual({ kind: "password", username: "judith", session: "s1" });
      await expect(setNewPassword(config, { username: "judith", session: "s1" }, "kurz")).rejects.toThrow("mindestens 10 Zeichen");
      const next = await setNewPassword(config, { username: "judith", session: "s1" }, "ein-langes-passwort");
      expect(next).toEqual({ kind: "setup", username: "judith", session: "s3", secret: "ABC" });
      expect(sent(fetch)[1].body).toEqual({
        ChallengeName: "NEW_PASSWORD_REQUIRED",
        ClientId: "client",
        Session: "s1",
        ChallengeResponses: { USERNAME: "judith", NEW_PASSWORD: "ein-langes-passwort" },
      });
    });

    it("sets the authenticator up while signed in", async () => {
      store.setItem("quarto.auth", JSON.stringify({ access_token: "acc", id_token: "x", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(ok({ UserMFASettingList: [] }))
        .mockResolvedValueOnce(failure(400, "InvalidParameterException"))
        .mockResolvedValueOnce(ok({ SecretCode: "SECRET" }))
        .mockResolvedValueOnce(ok({ Status: "SUCCESS" }))
        .mockResolvedValueOnce(ok({}))
        .mockResolvedValueOnce(ok({ UserMFASettingList: ["SOFTWARE_TOKEN_MFA"] }));
      vi.stubGlobal("fetch", fetch);
      expect(await hasAuthenticator(config)).toBe(false);
      expect(await startAuthenticatorSetup(config)).toBe("SECRET");
      await finishAuthenticatorSetup(config, "222222");
      expect(await hasAuthenticator(config)).toBe(true);
      const calls = sent(fetch);
      expect(calls.map((c) => c.target)).toEqual(["GetUser", "SetUserMFAPreference", "AssociateSoftwareToken", "VerifySoftwareToken", "SetUserMFAPreference", "GetUser"]);
      expect(calls[2].body).toEqual({ AccessToken: "acc" });
      expect(calls[4].body).toEqual({ AccessToken: "acc", SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true } });
      vi.stubGlobal("fetch", vi.fn(async () => ok({ Status: "ERROR" })));
      await expect(finishAuthenticatorSetup(config, "222222")).rejects.toThrow("Code stimmt nicht");
    });

    it("recognises an authenticator set up during login, where Cognito sets no preference", async () => {
      store.setItem("quarto.auth", JSON.stringify({ access_token: "acc", id_token: "x", refresh_token: "r", expires_at: Date.now() + 3_600_000 }));
      const fetch = vi.fn().mockResolvedValueOnce(ok({ UserMFASettingList: [] })).mockResolvedValueOnce(ok({}));
      vi.stubGlobal("fetch", fetch);
      expect(await hasAuthenticator(config)).toBe(true);
      expect(sent(fetch).map((c) => c.target)).toEqual(["GetUser", "SetUserMFAPreference"]);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(ok({})).mockRejectedValueOnce(new TypeError("offline")));
      await expect(hasAuthenticator(config)).rejects.toThrow("offline");
    });

    it("needs a login for the setup in the settings", async () => {
      await expect(startAuthenticatorSetup(config)).rejects.toThrow("Nicht angemeldet");
      await expect(finishAuthenticatorSetup(config, "123456")).rejects.toThrow("Nicht angemeldet");
      expect(await hasAuthenticator(config)).toBe(false);
    });

    it("builds the otpauth link for authenticator apps", () => {
      expect(otpauthUrl("david", "AB CD")).toBe("otpauth://totp/Quarto%3Adavid?secret=AB%20CD&issuer=Quarto");
    });
  });
});

describe("Refresh-Token im Cookie", () => {
  let store: MemoryStorage;
  const reloadFn = vi.fn();
  beforeEach(() => {
    store = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: store, location: { reload: reloadFn } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const stored = () => JSON.parse(store.getItem("quarto.auth") ?? "null");
  const route = (answers: Record<string, () => unknown>) =>
    vi.fn(async (url: string) => {
      const key = Object.keys(answers).find((k) => url.includes(k));
      if (!key) throw new Error(`unerwartet: ${url}`);
      return answers[key]();
    });

  it("zieht den Refresh-Token nach dem Login ins Cookie um", async () => {
    const fetch = route({ cognito: () => authResult({ RefreshToken: "r" }), "/api/auth/session": () => ({ ok: true, status: 204 }) });
    vi.stubGlobal("fetch", fetch);
    await login(config, "david", "pw");
    expect(stored().refresh_token).toBeUndefined();
    expect(stored().cookie).toBe(true);
    const [url, init] = fetch.mock.calls[1] as unknown as [string, { headers: Record<string, string>; body: string; credentials: string }];
    expect(url).toBe("/api/auth/session");
    expect(init.headers["x-quarto-auth"]).toBe("1");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(init.body)).toEqual({ refreshToken: "r" });
  });

  it("behält den Token im localStorage, wenn /api/auth nicht erreichbar ist", async () => {
    vi.stubGlobal("fetch", route({ cognito: () => authResult({ RefreshToken: "r" }), "/api/auth/session": () => Promise.reject(new TypeError("offline")) }));
    await login(config, "david", "pw");
    expect(stored().refresh_token).toBe("r");
    expect(stored().cookie).toBeUndefined();
  });

  it("erneuert über das Cookie", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", cookie: true, expires_at: Date.now() + 60_000 }));
    vi.stubGlobal("fetch", route({ "/api/auth/refresh": () => ({ ok: true, status: 200, json: async () => ({ AccessToken: "neu", IdToken: "id2", ExpiresIn: 3600 }) }) }));
    expect(await accessToken(config)).toBe("neu");
    expect(stored()).toMatchObject({ access_token: "neu", id_token: "id2", cookie: true });
    expect(stored().refresh_token).toBeUndefined();
  });

  it("meldet ab, wenn das Cookie nicht mehr gilt, aber nicht bei Serverfehlern", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", cookie: true, expires_at: 0 }));
    vi.stubGlobal("fetch", route({ "/api/auth/refresh": () => ({ ok: false, status: 502 }) }));
    await expect(accessToken(config)).rejects.toBeInstanceOf(TypeError);
    expect(isLoggedIn()).toBe(true);
    vi.stubGlobal("fetch", route({ "/api/auth/refresh": () => ({ ok: false, status: 401 }) }));
    expect(await accessToken(config)).toBeNull();
    expect(isLoggedIn()).toBe(false);
  });

  it("alte Anmeldung zieht beim Erneuern ins Cookie um", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "old", id_token: "x", refresh_token: "r", expires_at: 0 }));
    vi.stubGlobal("fetch", route({ cognito: () => authResult({ AccessToken: "neu" }), "/api/auth/session": () => ({ ok: true, status: 204 }) }));
    expect(await accessToken(config)).toBe("neu");
    expect(stored().cookie).toBe(true);
    expect(stored().refresh_token).toBeUndefined();
  });

  it("Abmelden löscht das Cookie über /api/auth/logout", async () => {
    store.setItem("quarto.auth", JSON.stringify({ access_token: "a", id_token: "x", cookie: true, expires_at: Date.now() + 3600e3 }));
    const fetch = route({ "/api/auth/logout": () => ({ ok: true, status: 204 }) });
    vi.stubGlobal("fetch", fetch);
    logout();
    expect((fetch.mock.calls[0] as unknown as [string, { keepalive: boolean }])[1].keepalive).toBe(true);
    expect(isLoggedIn()).toBe(false);
    expect(reloadFn).toHaveBeenCalled();
  });
});
