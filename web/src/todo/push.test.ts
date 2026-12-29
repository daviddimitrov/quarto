import { afterEach, describe, expect, it, vi } from "vitest";

import { currentSubscription, pushStatusText, pushSupported, testText, updateBadge, urlB64ToUint8Array } from "./push";

describe("push", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("decodes the VAPID key", () => {
    expect(Array.from(urlB64ToUint8Array("AQID-_8"))).toEqual([1, 2, 3, 251, 255]);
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
    expect(pushStatusText("unsupported")).toMatch(/Nur in der App/);
    expect(pushStatusText("denied")).toMatch(/Blockiert/);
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
