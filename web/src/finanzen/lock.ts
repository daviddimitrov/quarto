/**
 * Sperre für Finanzen mit Face ID bzw. Touch ID (WebAuthn, Schlüssel auf dem Gerät).
 *
 * Das ist eine Sperre gegen jemanden, der das entsperrte iPhone in der Hand hat, kein zweiter Login:
 * Der Schlüssel wird nur im Browser geprüft, der Server sieht davon nichts. Ist die Sperre an, fragt
 * Finanzen nach Face ID, wenn man länger als LOCK_AFTER_MS nicht mehr in Finanzen war.
 * Pro Gerät: Die Kennung des Schlüssels liegt im localStorage dieses Geräts.
 */

const KEY = "quarto.finanzen.lock";
export const LOCK_AFTER_MS = 5 * 60 * 1000;

let lastSeen = 0;

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function b64u(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function unb64u(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function credentialId(): string | null {
  return store()?.getItem(KEY) ?? null;
}

export const lockEnabled = () => credentialId() !== null;

/** Gibt es Face ID / Touch ID für Web-Apps auf diesem Gerät? */
export async function lockSupported(): Promise<boolean> {
  try {
    return typeof PublicKeyCredential !== "undefined" && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

/** Finanzen ist gerade zu sehen: Zeit merken. */
export function markSeen(now = Date.now()): void {
  lastSeen = now;
}

/** Gesperrt, wenn die Sperre an ist und Finanzen zu lange nicht zu sehen war. */
export function isLocked(now = Date.now(), enabled = lockEnabled()): boolean {
  return enabled && now - lastSeen > LOCK_AFTER_MS;
}

/** Legt einen Schlüssel auf dem Gerät an (fragt Face ID ab) und schaltet die Sperre ein. */
export async function enableLock(user: string): Promise<void> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Quarto Finanzen" },
      user: { id: randomBytes(16), name: user, displayName: `${user} · Finanzen-Sperre` },
      challenge: randomBytes(32),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error("Face ID abgebrochen");
  store()?.setItem(KEY, b64u(credential.rawId));
  markSeen();
}

export function disableLock(): void {
  store()?.removeItem(KEY);
}

/** Fragt Face ID ab. Muss aus einem Tipp heraus kommen, sonst lässt Safari es nicht zu. */
export async function unlock(): Promise<void> {
  const id = credentialId();
  if (!id) return;
  const result = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [{ type: "public-key", id: unb64u(id), transports: ["internal"] }],
      userVerification: "required",
      timeout: 60_000,
    },
  });
  if (!result) throw new Error("Face ID abgebrochen");
  markSeen();
}
