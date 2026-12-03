/**
 * Mitteilungen und Zahl am App-Icon, wie in der bisherigen App. Der Service Worker (`public/sw.js`)
 * zeigt die Mitteilungen und setzt die Zahl, auch wenn die App zu ist.
 */

/** Gerätekennung wie im Backend: erste 32 Zeichen des SHA-256 vom Push-Endpoint. Geht als X-Quarto-Device mit. */
export const DEVICE_KEY = "quarto.todo.device";

export function urlB64ToUint8Array(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob((text + "=".repeat((4 - (text.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function deviceId(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function storedDevice(): string | null {
  try {
    return storage()?.getItem(DEVICE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Kennung merken (oder vergessen), damit Änderungen von hier keine Mitteilung an dieses Gerät auslösen. */
export async function rememberDevice(endpoint: string | null): Promise<void> {
  try {
    if (endpoint) storage()?.setItem(DEVICE_KEY, await deviceId(endpoint));
    else storage()?.removeItem(DEVICE_KEY);
  } catch {
    /* Speicher voll oder gesperrt, die App läuft dann ohne */
  }
}

export function pushSupported(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Zahl am App-Icon: offene Aufgaben von heute. Null heißt noch nicht geladen, dann nichts ändern. */
export function updateBadge(count: number | null, nav: Partial<Pick<Navigator, "setAppBadge" | "clearAppBadge">> = navigator): void {
  if (count == null || !nav.setAppBadge || !nav.clearAppBadge) return;
  (count ? nav.setAppBadge(count) : nav.clearAppBadge()).catch(() => undefined);
}

/** Status-Text unter „Auf diesem Gerät“. */
export type PushState = "unsupported" | "denied" | "on" | "off";

export function pushStatusText(state: PushState): string {
  switch (state) {
    case "unsupported":
      return "Auf dem iPhone nur in der App vom Homescreen, nicht in Safari.";
    case "denied":
      return "Mitteilungen sind für Quarto blockiert. In den Einstellungen unter Mitteilungen wieder erlauben.";
    case "on":
      return "Aktiv auf diesem Gerät.";
    default:
      return "Auf diesem Gerät aus.";
  }
}

export function testText(sent: number): string {
  return sent ? `Gesendet an ${sent} Gerät${sent === 1 ? "" : "e"}.` : "Kein Gerät erreicht.";
}
