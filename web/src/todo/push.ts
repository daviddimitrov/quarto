/**
 * Mitteilungen und Zahl am App-Icon, wie in der bisherigen App. Der Service Worker (`public/sw.js`)
 * zeigt die Mitteilungen und setzt die Zahl, auch wenn die App zu ist.
 */

export function urlB64ToUint8Array(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob((text + "=".repeat((4 - (text.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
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
