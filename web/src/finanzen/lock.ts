/**
 * Wann Finanzen nach der PIN fragt: beim Öffnen und wenn man länger als LOCK_AFTER_MS nicht mehr dort war.
 *
 * Das ist eine Sperre gegen jemanden, der das entsperrte iPhone in der Hand hat, kein zweiter Login.
 * Die PIN gehört zum Konto und gilt auf allen Geräten, geprüft wird sie auf dem Server (haushalt/pin.py).
 */

export const LOCK_AFTER_MS = 5 * 60 * 1000;

let lastSeen = 0;

/** Finanzen ist gerade zu sehen: Zeit merken. */
export function markSeen(now = Date.now()): void {
  lastSeen = now;
}

/** Gesperrt, wenn Finanzen zu lange nicht zu sehen war. */
export function isLocked(now = Date.now()): boolean {
  return now - lastSeen > LOCK_AFTER_MS;
}
