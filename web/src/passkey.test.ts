import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addPasskey, deletePasskey, lastUser, listPasskeys, login, loginWithPasskey } from "./auth";
import { authenticationJSON, creationOptions, fromB64u, platformAuthenticator, registrationJSON, requestOptions, toB64u } from "./webauthn";

const config = { region: "eu-central-1", userPoolClientId: "client" };
const jwt = (payload: object) => `h.${btoa(JSON.stringify(payload))}.s`;
const bytes = (...b: number[]) => new Uint8Array(b).buffer;

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const ok = (body: object) => ({ ok: true, status: 200, json: async () => body });
const tokens = { AuthenticationResult: { AccessToken: jwt({ username: "david" }), IdToken: "id", RefreshToken: "r", ExpiresIn: 3600 } };

/** Antworten der Reihe nach, und merkt sich Aktion und Body jedes Aufrufs. */
function cognitoMock(...answers: object[]) {
  const calls: { action: string; body: Record<string, unknown> }[] = [];
  const fetch = vi.fn(async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ action: init.headers["x-amz-target"].split(".").pop() ?? "", body: JSON.parse(init.body) });
    const next = answers.shift();
    return next && "ok" in next ? next : ok(next ?? {});
  });
  vi.stubGlobal("fetch", fetch);
  return calls;
}

const assertion = {
  id: "-_8",
  rawId: bytes(251, 255),
  type: "public-key",
  authenticatorAttachment: "platform",
  getClientExtensionResults: () => ({}),
  response: { clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3), userHandle: bytes(4) },
};

const attestation = {
  id: "AQ",
  rawId: bytes(1),
  type: "public-key",
  authenticatorAttachment: "platform",
  getClientExtensionResults: () => ({}),
  response: { clientDataJSON: bytes(5), attestationObject: bytes(6), getTransports: () => ["internal", "hybrid"] },
};

describe("webauthn", () => {
  it("base64url hin und zurück, ohne Füllzeichen", () => {
    const data = bytes(251, 255, 0, 1, 2);
    expect(toB64u(data)).toBe("-_8AAQI");
    expect([...new Uint8Array(fromB64u("-_8AAQI"))]).toEqual([251, 255, 0, 1, 2]);
    expect(toB64u(new Uint8Array([9, 251, 255]).subarray(1))).toBe("-_8");
  });

  it("macht aus Cognitos JSON Optionen für den Browser", () => {
    const create = creationOptions({
      challenge: "AQI",
      rp: { id: "quarto.daviddimitrov.de", name: "Quarto" },
      user: { id: "Aw", name: "david", displayName: "david" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      excludeCredentials: [{ id: "BA", type: "public-key", transports: ["internal"] }],
    });
    expect([...new Uint8Array(create.challenge as ArrayBuffer)]).toEqual([1, 2]);
    expect([...new Uint8Array(create.user.id as ArrayBuffer)]).toEqual([3]);
    expect([...new Uint8Array(create.excludeCredentials?.[0].id as ArrayBuffer)]).toEqual([4]);
    expect(create.rp.id).toBe("quarto.daviddimitrov.de");

    const get = requestOptions({ challenge: "BQ", userVerification: "required" });
    expect([...new Uint8Array(get.challenge as ArrayBuffer)]).toEqual([5]);
    expect(get.allowCredentials).toBeUndefined();
    expect(get.userVerification).toBe("required");
  });

  it("schickt Antworten des Browsers als JSON", () => {
    expect(authenticationJSON(assertion as unknown as PublicKeyCredential)).toEqual({
      id: "-_8",
      rawId: "-_8",
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: { clientDataJSON: "AQ", authenticatorData: "Ag", signature: "Aw", userHandle: "BA" },
    });
    expect(registrationJSON(attestation as unknown as PublicKeyCredential).response).toEqual({
      clientDataJSON: "BQ",
      attestationObject: "Bg",
      transports: ["internal", "hybrid"],
    });
  });

  it("erkennt Face ID nur, wenn der Browser es meldet", async () => {
    expect(await platformAuthenticator()).toBe(false);
    vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
    expect(await platformAuthenticator()).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("Passkeys", () => {
  let store: MemoryStorage;
  const get = vi.fn();
  const create = vi.fn();

  beforeEach(() => {
    store = new MemoryStorage();
    get.mockReset();
    create.mockReset();
    vi.stubGlobal("window", { localStorage: store, location: { reload: vi.fn() } });
    vi.stubGlobal("navigator", { credentials: { get, create } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("meldet mit Face ID an und merkt sich den Namen", async () => {
    const calls = cognitoMock(
      {
        ChallengeName: "WEB_AUTHN",
        Session: "s1",
        ChallengeParameters: { CREDENTIAL_REQUEST_OPTIONS: JSON.stringify({ challenge: "AQI", rpId: "quarto.daviddimitrov.de", userVerification: "required" }) },
      },
      tokens,
    );
    get.mockResolvedValue(assertion);

    expect(await loginWithPasskey(config, " David ")).toEqual({ kind: "done" });

    expect(calls[0]).toEqual({
      action: "InitiateAuth",
      body: { AuthFlow: "USER_AUTH", ClientId: "client", AuthParameters: { USERNAME: "David", PREFERRED_CHALLENGE: "WEB_AUTHN" } },
    });
    expect(get.mock.calls[0][0].publicKey.rpId).toBe("quarto.daviddimitrov.de");
    expect(calls[1].action).toBe("RespondToAuthChallenge");
    expect(calls[1].body).toMatchObject({ ChallengeName: "WEB_AUTHN", Session: "s1", ChallengeResponses: { USERNAME: "David" } });
    const credential = JSON.parse((calls[1].body.ChallengeResponses as { CREDENTIAL: string }).CREDENTIAL);
    expect(credential.response.signature).toBe("Aw");
    expect(JSON.parse(store.getItem("quarto.auth") ?? "{}").refresh_token).toBe("r");
    expect(lastUser()).toBe("David");
  });

  it("ohne Namen oder ohne Passkey gibt es eine verständliche Meldung", async () => {
    await expect(loginWithPasskey(config, "  ")).rejects.toThrow("Namen");
    cognitoMock({ ChallengeName: "SELECT_CHALLENGE", Session: "s" });
    await expect(loginWithPasskey(config, "david")).rejects.toThrow("noch kein Passkey");
  });

  it("Abbrechen bei Face ID landet nicht als englische Fehlermeldung", async () => {
    cognitoMock({ ChallengeName: "WEB_AUTHN", Session: "s", ChallengeParameters: { CREDENTIAL_REQUEST_OPTIONS: '{"challenge":"AQ"}' } });
    get.mockRejectedValue(new DOMException("The operation was aborted", "NotAllowedError"));
    await expect(loginWithPasskey(config, "david")).rejects.toThrow("Face ID abgebrochen");

    cognitoMock({ ChallengeName: "WEB_AUTHN", Session: "s", ChallengeParameters: { CREDENTIAL_REQUEST_OPTIONS: '{"challenge":"AQ"}' } });
    get.mockResolvedValue(null);
    await expect(loginWithPasskey(config, "david")).rejects.toThrow("Face ID abgebrochen");
  });

  it("merkt sich den Namen auch beim Passwort-Login", async () => {
    cognitoMock(tokens);
    await login(config, "David", "geheim");
    expect(lastUser()).toBe("David");
  });

  describe("angemeldet", () => {
    beforeEach(() => {
      store.setItem("quarto.auth", JSON.stringify({ access_token: jwt({ username: "david" }), id_token: "id", refresh_token: "r", expires_at: Date.now() + 3600e3 }));
    });

    it("legt einen Passkey an", async () => {
      const calls = cognitoMock(
        {
          CredentialCreationOptions: {
            challenge: "AQ",
            rp: { id: "quarto.daviddimitrov.de", name: "Quarto" },
            user: { id: "Ag", name: "david", displayName: "david" },
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          },
        },
        {},
      );
      create.mockResolvedValue(attestation);

      await addPasskey(config);

      expect(calls.map((c) => c.action)).toEqual(["StartWebAuthnRegistration", "CompleteWebAuthnRegistration"]);
      expect(calls[1].body.Credential).toMatchObject({ id: "AQ", response: { attestationObject: "Bg" } });
      expect(lastUser()).toBe("david");
    });

    it("meldet einen schon vorhandenen Passkey verständlich", async () => {
      cognitoMock({ CredentialCreationOptions: { challenge: "AQ", rp: { name: "Q" }, user: { id: "Ag", name: "d", displayName: "d" }, pubKeyCredParams: [] } });
      create.mockRejectedValue(new DOMException("exists", "InvalidStateError"));
      await expect(addPasskey(config)).rejects.toThrow("schon einen Passkey");
    });

    it("listet und löscht Passkeys", async () => {
      const calls = cognitoMock(
        { Credentials: [{ CredentialId: "c1", FriendlyCredentialName: "iCloud-Schlüsselbund", CreatedAt: 1_764_800_000 }, { CredentialId: "c2" }] },
        {},
      );
      const keys = await listPasskeys(config);
      expect(keys).toEqual([
        { id: "c1", name: "iCloud-Schlüsselbund", created: new Date(1_764_800_000 * 1000).toISOString() },
        { id: "c2", name: "Passkey", created: "" },
      ]);
      await deletePasskey(config, "c1");
      expect(calls[1]).toMatchObject({ action: "DeleteWebAuthnCredential", body: { CredentialId: "c1" } });
    });

    it("ohne Anmeldung geht nichts", async () => {
      store.removeItem("quarto.auth");
      await expect(listPasskeys(config)).rejects.toThrow("Nicht angemeldet");
    });
  });
});
