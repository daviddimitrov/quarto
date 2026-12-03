import { afterEach, describe, expect, it, vi } from "vitest";

import { currentSubscription, DEVICE_KEY, deviceId, pushStatusText, pushSupported, rememberDevice, storedDevice, testText, updateBadge, urlB64ToUint8Array } from "./push";

class MemoryStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

describe("push", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("decodes the VAPID key and hashes the endpoint like the backend", async () => {
    expect(Array.from(urlB64ToUint8Array("AQID-_8"))).toEqual([1, 2, 3, 251, 255]);
    // sha256("abc")
    expect(await deviceId("abc")).toBe("ba7816bf8f01cfea414140de5dae2223");
  });

  it("remembers and forgets the device", async () => {
    const store = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: store });
    expect(storedDevice()).toBeNull();
    await rememberDevice("abc");
    expect(store.getItem(DEVICE_KEY)).toBe("ba7816bf8f01cfea414140de5dae2223");
    expect(storedDevice()).toBe("ba7816bf8f01cfea414140de5dae2223");
    await rememberDevice(null);
    expect(storedDevice()).toBeNull();
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("blockiert");
      },
    });
    expect(storedDevice()).toBeNull();
    await expect(rememberDevice("abc")).resolves.toBeUndefined();
    vi.stubGlobal("window", { localStorage: { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("voll"); } } });
    expect(storedDevice()).toBeNull();
    await expect(rememberDevice("abc")).resolves.toBeUndefined();
  });

  it("knows whether push works here", () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("window", {});
    expect(pushSupported()).toBe(false);
    vi.stubGlobal("navigator", { serviceWorker: {} });
    vi.stubGlobal("window", { PushManager: {}, Notification: {} });
    expect(pushSupported()).toBe(true);
  });

  it("sets the badge only when the count is known", () => {
    const nav = { setAppBadge: vi.fn(async () => undefined), clearAppBadge: vi.fn(async () => undefined) };
    updateBadge(null, nav);
    updateBadge(3, nav);
    updateBadge(0, nav);
    expect(nav.setAppBadge).toHaveBeenCalledWith(3);
    expect(nav.clearAppBadge).toHaveBeenCalledTimes(1);
    nav.setAppBadge.mockRejectedValueOnce(new Error("nein"));
    expect(() => updateBadge(2, nav)).not.toThrow();
    expect(() => updateBadge(2, {})).not.toThrow();
  });

  it("writes the status texts", () => {
    expect(pushStatusText("unsupported")).toMatch(/Homescreen/);
    expect(pushStatusText("denied")).toMatch(/blockiert/);
    expect(pushStatusText("on")).toBe("Aktiv auf diesem Gerät.");
    expect(pushStatusText("off")).toBe("Auf diesem Gerät aus.");
    expect([testText(0), testText(1), testText(2)]).toEqual(["Kein Gerät erreicht.", "Gesendet an 1 Gerät.", "Gesendet an 2 Geräte."]);
  });

  it("finds the current subscription only with a registration", async () => {
    const sub = { endpoint: "e" };
    const getRegistration = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ pushManager: { getSubscription: () => Promise.resolve(sub) } });
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration } });
    expect(await currentSubscription()).toBeNull();
    expect(await currentSubscription()).toBe(sub);
    expect(getRegistration).toHaveBeenCalledWith("/");
  });
});
