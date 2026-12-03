import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LOCK_AFTER_MS, credentialId, disableLock, enableLock, isLocked, lockEnabled, lockSupported, markSeen, unlock } from "./lock";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("Finanzen-Sperre: Zeit", () => {
  beforeEach(() => markSeen(1_000_000));

  it("ist ohne eingeschaltete Sperre nie gesperrt", () => {
    expect(isLocked(1_000_000 + LOCK_AFTER_MS * 10, false)).toBe(false);
  });

  it("bleibt offen, solange man gerade erst in Finanzen war", () => {
    expect(isLocked(1_000_000 + LOCK_AFTER_MS, true)).toBe(false);
  });

  it("sperrt nach mehr als fünf Minuten Pause", () => {
    expect(isLocked(1_000_000 + LOCK_AFTER_MS + 1, true)).toBe(true);
  });

  it("ist beim ersten Öffnen gesperrt", () => {
    markSeen(0);
    expect(isLocked(Date.now(), true)).toBe(true);
  });
});

describe("Finanzen-Sperre: Face ID", () => {
  const create = vi.fn();
  const get = vi.fn();

  beforeEach(() => {
    create.mockReset();
    get.mockReset();
    vi.stubGlobal("window", { localStorage: memoryStorage() });
    vi.stubGlobal("navigator", { credentials: { create, get } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("schaltet ein, merkt sich den Schlüssel und entsperrt damit", async () => {
    create.mockResolvedValue({ rawId: new Uint8Array([251, 255, 1]).buffer });
    await enableLock("david");
    expect(lockEnabled()).toBe(true);
    expect(credentialId()).toBe("-_8B");
    expect(create.mock.calls[0][0].publicKey.authenticatorSelection.userVerification).toBe("required");

    markSeen(0);
    get.mockResolvedValue({});
    await unlock();
    const allowed = get.mock.calls[0][0].publicKey.allowCredentials[0].id as Uint8Array;
    expect([...allowed]).toEqual([251, 255, 1]);
    expect(isLocked()).toBe(false);

    disableLock();
    expect(lockEnabled()).toBe(false);
  });

  it("bleibt aus, wenn Face ID abgebrochen wird", async () => {
    create.mockResolvedValue(null);
    await expect(enableLock("david")).rejects.toThrow("abgebrochen");
    expect(lockEnabled()).toBe(false);
  });

  it("bleibt gesperrt, wenn Face ID beim Entsperren abgebrochen wird", async () => {
    create.mockResolvedValue({ rawId: new Uint8Array([1]).buffer });
    await enableLock("david");
    markSeen(0);
    get.mockResolvedValue(null);
    await expect(unlock()).rejects.toThrow("abgebrochen");
    expect(isLocked()).toBe(true);
  });

  it("entsperren ohne Schlüssel fragt nichts ab", async () => {
    await unlock();
    expect(get).not.toHaveBeenCalled();
  });

  it("ohne Speicher ist die Sperre aus", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blockiert");
      },
    });
    expect(lockEnabled()).toBe(false);
  });

  it("erkennt, ob es Face ID für Web-Apps gibt", async () => {
    expect(await lockSupported()).toBe(false);
    vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true) });
    expect(await lockSupported()).toBe(true);
    vi.stubGlobal("PublicKeyCredential", { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.reject(new Error("x")) });
    expect(await lockSupported()).toBe(false);
  });
});
