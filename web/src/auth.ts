import { authenticationJSON, creationOptions, registrationJSON, requestOptions, type CreationOptionsJSON, type RequestOptionsJSON } from "./webauthn";

/**
 * Login über den gemeinsamen User Pool von Quarto: Name und Passwort direkt an Cognito
 * (USER_PASSWORD_AUTH), Refresh-Token 365 Tage. So bleibt man als App auf dem Homescreen
 * dauerhaft angemeldet, ohne Weiterleitung auf eine fremde Login-Seite. Den Refresh-Token hält
 * /api/auth im HttpOnly-Cookie, im localStorage liegen nur Access- und ID-Token (1 Stunde).
 */

export interface AppConfig {
  region: string;
  userPoolClientId: string;
}

interface Tokens {
  access_token: string;
  id_token: string;
  /** Nur noch für alte Anmeldungen und als Rückfall, wenn /api/auth nicht erreichbar war. */
  refresh_token?: string;
  /** Der Refresh-Token liegt im HttpOnly-Cookie von /api/auth (web-infra/auth/session.py). */
  cookie?: boolean;
  expires_at: number;
}

/** Fehler, die Cognito bewusst meldet (falsches Passwort, Token abgelehnt), im Gegensatz zu Netzfehlern. */
export class AuthError extends Error {}

const TOKEN_KEY = "quarto.auth";
// Tokens aus dem alten Hosted-UI-Login, werden beim ersten Start entfernt
const OLD_KEYS = ["hh.tokens", "hh.pkce", "hh.retry"];

// localStorage statt sessionStorage: als App auf dem Homescreen bleibt man sonst nicht angemeldet.
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readTokens(): Tokens | null {
  try {
    const raw = storage()?.getItem(TOKEN_KEY);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}

function writeTokens(tokens: Tokens | null): void {
  try {
    if (tokens) storage()?.setItem(TOKEN_KEY, JSON.stringify(tokens));
    else storage()?.removeItem(TOKEN_KEY);
  } catch {
    /* Speicher nicht verfügbar: Login gilt nur für diese Seite */
  }
}

export function forgetOldLogin(): void {
  for (const key of OLD_KEYS) storage()?.removeItem(key);
}

const MESSAGES: Record<string, string> = {
  CodeMismatchException: "Code stimmt nicht, bitte den aktuellen Code eingeben",
  EnableSoftwareTokenMFAException: "Code stimmt nicht, bitte den aktuellen Code eingeben",
  ExpiredCodeException: "Code ist abgelaufen, bitte den nächsten eingeben",
  NotAuthorizedException: "Name oder Passwort falsch",
  UserNotFoundException: "Name oder Passwort falsch",
  PasswordResetRequiredException: "Passwort muss zurückgesetzt werden",
  TooManyRequestsException: "Zu viele Versuche, bitte kurz warten",
  InvalidPasswordException: "Das Passwort braucht mindestens 10 Zeichen, darunter Kleinbuchstaben und Ziffern",
};

interface AuthResult {
  AccessToken: string;
  IdToken: string;
  RefreshToken?: string;
  ExpiresIn: number;
}

// Feste Liste statt die URL aus config.json zusammenzusetzen: Tokens und Passwort gehen nur an Cognito.
const COGNITO_ENDPOINTS: Record<string, string> = {
  "eu-central-1": "https://cognito-idp.eu-central-1.amazonaws.com/",
};

function cognitoEndpoint(region: string): string {
  const endpoint = COGNITO_ENDPOINTS[region];
  if (!endpoint) throw new AuthError(`Unbekannte Region ${region}`);
  return endpoint;
}

/** Ein Aufruf der Cognito-API. Wirft AuthError, wenn Cognito ablehnt, und TypeError bei Netzfehlern. */
async function cognito<T>(config: AppConfig, action: string, body: object): Promise<T> {
  const res = await fetch(cognitoEndpoint(config.region), {
    method: "POST",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": `AWSCognitoIdentityProviderService.${action}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const type = String(data.__type ?? "").split("#").pop() ?? "";
    const detail = [type, data.message].filter(Boolean).join(": ");
    throw new AuthError(MESSAGES[type] ?? `Anmeldung fehlgeschlagen (${res.status}${detail ? `, ${detail}` : ""})`);
  }
  return data as T;
}

interface AuthResponse {
  AuthenticationResult?: AuthResult;
  ChallengeName?: string;
  Session?: string;
}

async function initiate(config: AppConfig, flow: string, params: Record<string, string>): Promise<AuthResponse> {
  return cognito<AuthResponse>(config, "InitiateAuth", {
    AuthFlow: flow,
    ClientId: config.userPoolClientId,
    AuthParameters: params,
  });
}

async function initiateAuth(config: AppConfig, flow: string, params: Record<string, string>): Promise<AuthResult> {
  const data = await initiate(config, flow, params);
  if (!data.AuthenticationResult) {
    throw new AuthError(`Anmeldung nicht abgeschlossen (${data.ChallengeName ?? "unbekannt"})`);
  }
  return data.AuthenticationResult;
}

function toTokens(result: AuthResult, refresh?: string): Tokens {
  return {
    access_token: result.AccessToken,
    id_token: result.IdToken,
    refresh_token: result.RefreshToken ?? refresh,
    expires_at: Date.now() + result.ExpiresIn * 1000,
  };
}

/**
 * Zweiter Schritt beim Login. Der Pool verlangt einen Code aus einer Authenticator-App (TOTP):
 * - `code`: App ist eingerichtet, 6-stelligen Code eingeben
 * - `setup`: noch keine App eingerichtet, erst `secret` in die App übernehmen, dann den ersten Code bestätigen
 * - `password`: erstes Anmelden mit dem vorläufigen Passwort aus der Einladung, eigenes Passwort vergeben
 */
export type LoginStep =
  | { kind: "done" }
  | { kind: "password"; username: string; session: string }
  | { kind: "code"; username: string; session: string }
  | { kind: "setup"; username: string; session: string; secret: string };

const CODE_RE = /^\d{6}$/;

function cleanCode(code: string): string {
  const digits = code.replace(/\s/g, "");
  if (!CODE_RE.test(digits)) throw new AuthError("Der Code hat 6 Ziffern");
  return digits;
}

/** Antwort von Cognito in den nächsten Schritt übersetzen. Unbekannte Challenges sind ein Fehler. */
// ---------- Refresh-Token im HttpOnly-Cookie ----------

const AUTH_BASE = "/api/auth";
// Ein fremdes Formular kann diesen Header nicht setzen, siehe session.py
const AUTH_HEADERS = { "content-type": "application/json", "x-quarto-auth": "1" };

/**
 * Gibt den Refresh-Token an /api/auth ab, dort landet er im HttpOnly-Cookie und verschwindet aus dem
 * localStorage. Klappt das nicht (kein Netz, Backend noch nicht da), bleibt er wie bisher im localStorage.
 */
async function moveRefreshToCookie(tokens: Tokens): Promise<Tokens> {
  if (!tokens.refresh_token) return tokens;
  try {
    const res = await fetch(`${AUTH_BASE}/session`, {
      method: "POST",
      headers: AUTH_HEADERS,
      credentials: "same-origin",
      body: JSON.stringify({ refreshToken: tokens.refresh_token }),
    });
    if (res.status !== 204) return tokens;
  } catch {
    return tokens;
  }
  const moved: Tokens = { ...tokens, cookie: true };
  delete moved.refresh_token;
  return moved;
}

async function refreshFromCookie(tokens: Tokens): Promise<string | null> {
  const res = await fetch(`${AUTH_BASE}/refresh`, { method: "POST", headers: AUTH_HEADERS, credentials: "same-origin" });
  if (res.status === 401) {
    writeTokens(null);
    return null;
  }
  if (!res.ok) throw new TypeError(`Erneuern fehlgeschlagen (${res.status})`);
  const fresh = { ...toTokens((await res.json()) as AuthResult), cookie: true };
  delete fresh.refresh_token;
  writeTokens({ ...fresh, id_token: fresh.id_token || tokens.id_token });
  return fresh.access_token;
}

async function nextStep(config: AppConfig, username: string, data: AuthResponse): Promise<LoginStep> {
  if (data.AuthenticationResult) {
    writeTokens(await moveRefreshToCookie(toTokens(data.AuthenticationResult)));
    return { kind: "done" };
  }
  const session = data.Session ?? "";
  if (data.ChallengeName === "SOFTWARE_TOKEN_MFA") return { kind: "code", username, session };
  if (data.ChallengeName === "NEW_PASSWORD_REQUIRED") return { kind: "password", username, session };
  if (data.ChallengeName === "MFA_SETUP") {
    const assoc = await cognito<{ SecretCode: string; Session?: string }>(config, "AssociateSoftwareToken", { Session: session });
    return { kind: "setup", username, session: assoc.Session ?? session, secret: assoc.SecretCode };
  }
  throw new AuthError(`Anmeldung nicht abgeschlossen (${data.ChallengeName ?? "unbekannt"})`);
}

/** Login mit Name und Passwort. Wirft AuthError mit lesbarer Meldung. */
export async function login(config: AppConfig, username: string, password: string): Promise<LoginStep> {
  const name = username.trim();
  rememberUser(name);
  return nextStep(config, name, await initiate(config, "USER_PASSWORD_AUTH", { USERNAME: name, PASSWORD: password }));
}

/** Abgelaufene Login-Sitzung meldet Cognito wie ein falsches Passwort. Hier ist klar, was gemeint ist. */
async function inSession<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof AuthError && err.message === MESSAGES.NotAuthorizedException) {
      throw new AuthError("Zu lange gewartet, bitte noch einmal anmelden");
    }
    throw err;
  }
}

/** Code aus der Authenticator-App beim Login. */
export async function confirmLoginCode(config: AppConfig, step: { username: string; session: string }, code: string): Promise<LoginStep> {
  const digits = cleanCode(code);
  const data = await inSession(() =>
    cognito<AuthResponse>(config, "RespondToAuthChallenge", {
      ChallengeName: "SOFTWARE_TOKEN_MFA",
      ClientId: config.userPoolClientId,
      Session: step.session,
      ChallengeResponses: { USERNAME: step.username, SOFTWARE_TOKEN_MFA_CODE: digits },
    }),
  );
  return nextStep(config, step.username, data);
}

/** Einrichtung beim Login: ersten Code bestätigen, danach ist man angemeldet (oder wird noch einmal nach einem Code gefragt). */
export async function confirmLoginSetup(config: AppConfig, step: { username: string; session: string }, code: string): Promise<LoginStep> {
  const digits = cleanCode(code);
  const verified = await inSession(() =>
    cognito<{ Status: string; Session?: string }>(config, "VerifySoftwareToken", {
      Session: step.session,
      UserCode: digits,
      FriendlyDeviceName: "Quarto",
    }),
  );
  if (verified.Status !== "SUCCESS") throw new AuthError("Code stimmt nicht, bitte den aktuellen Code eingeben");
  const data = await inSession(() =>
    cognito<AuthResponse>(config, "RespondToAuthChallenge", {
      ChallengeName: "MFA_SETUP",
      ClientId: config.userPoolClientId,
      Session: verified.Session ?? step.session,
      ChallengeResponses: { USERNAME: step.username },
    }),
  );
  return nextStep(config, step.username, data);
}

/** Erstes Anmelden: eigenes Passwort statt des vorläufigen aus der Einladung. Danach folgt die Zwei-Faktor-Einrichtung. */
export async function setNewPassword(config: AppConfig, step: { username: string; session: string }, password: string): Promise<LoginStep> {
  if (password.length < 10) throw new AuthError(MESSAGES.InvalidPasswordException);
  const data = await inSession(() =>
    cognito<AuthResponse>(config, "RespondToAuthChallenge", {
      ChallengeName: "NEW_PASSWORD_REQUIRED",
      ClientId: config.userPoolClientId,
      Session: step.session,
      ChallengeResponses: { USERNAME: step.username, NEW_PASSWORD: password },
    }),
  );
  return nextStep(config, step.username, data);
}

/** Link für die Authenticator-App (QR-Code oder direkt antippen). */
export function otpauthUrl(username: string, secret: string): string {
  const label = encodeURIComponent(`Quarto:${username}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=Quarto`;
}

/** Ist für den angemeldeten Nutzer eine Authenticator-App eingerichtet? */
export async function hasAuthenticator(config: AppConfig): Promise<boolean> {
  const token = await accessToken(config);
  if (!token) return false;
  const user = await cognito<{ UserMFASettingList?: string[] }>(config, "GetUser", { AccessToken: token });
  if ((user.UserMFASettingList ?? []).includes("SOFTWARE_TOKEN_MFA")) return true;
  // Bei der Einrichtung im Login (MFA_SETUP) setzt Cognito keine Präferenz, die Liste bleibt leer.
  // Gegenprobe: Die Präferenz lässt sich nur setzen, wenn eine bestätigte App existiert.
  try {
    await cognito(config, "SetUserMFAPreference", {
      AccessToken: token,
      SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
    });
    return true;
  } catch (err) {
    if (err instanceof AuthError) return false;
    throw err;
  }
}

/** Einrichtung im angemeldeten Zustand, Schritt 1: neues Geheimnis für die App. */
export async function startAuthenticatorSetup(config: AppConfig): Promise<string> {
  const token = await accessToken(config);
  if (!token) throw new AuthError("Nicht angemeldet");
  const assoc = await cognito<{ SecretCode: string }>(config, "AssociateSoftwareToken", { AccessToken: token });
  return assoc.SecretCode;
}

/** Schritt 2: ersten Code bestätigen und die App als zweiten Faktor einschalten. */
export async function finishAuthenticatorSetup(config: AppConfig, code: string): Promise<void> {
  const token = await accessToken(config);
  if (!token) throw new AuthError("Nicht angemeldet");
  const verified = await cognito<{ Status: string }>(config, "VerifySoftwareToken", {
    AccessToken: token,
    UserCode: cleanCode(code),
    FriendlyDeviceName: "Quarto",
  });
  if (verified.Status !== "SUCCESS") throw new AuthError("Code stimmt nicht, bitte den aktuellen Code eingeben");
  await cognito(config, "SetUserMFAPreference", {
    AccessToken: token,
    SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
  });
}

// ---------- Passkeys (Face ID, Touch ID) ----------

const LAST_USER_KEY = "quarto.lastUser";

/** Name der letzten Anmeldung, damit Face ID beim nächsten Login nur einen Tipp braucht. */
export function lastUser(): string {
  try {
    return storage()?.getItem(LAST_USER_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberUser(name: string): void {
  try {
    storage()?.setItem(LAST_USER_KEY, name);
  } catch {
    /* egal */
  }
}

/** Face ID abfragen. Abbrechen oder Ablehnen meldet der Browser als DOMException, hier mit lesbarer Meldung. */
async function faceId(ask: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
  let credential: Credential | null;
  try {
    credential = await ask();
  } catch (err) {
    if (err instanceof DOMException && err.name === "InvalidStateError") throw new AuthError("Auf diesem Gerät gibt es schon einen Passkey");
    throw new AuthError("Face ID abgebrochen");
  }
  if (!credential) throw new AuthError("Face ID abgebrochen");
  return credential as PublicKeyCredential;
}

/**
 * Anmeldung mit Passkey: Cognito schickt eine Aufgabe, Face ID unterschreibt sie, Cognito gibt die Tokens.
 * Ein Passkey mit Face ID zählt im Pool als zwei Faktoren, ein Code aus der Authenticator-App entfällt.
 */
export async function loginWithPasskey(config: AppConfig, username: string): Promise<LoginStep> {
  const name = username.trim();
  if (!name) throw new AuthError("Bitte zuerst deinen Namen eingeben");
  const start = await cognito<AuthResponse & { ChallengeParameters?: Record<string, string> }>(config, "InitiateAuth", {
    AuthFlow: "USER_AUTH",
    ClientId: config.userPoolClientId,
    AuthParameters: { USERNAME: name, PREFERRED_CHALLENGE: "WEB_AUTHN" },
  });
  const options = start.ChallengeParameters?.CREDENTIAL_REQUEST_OPTIONS;
  if (start.ChallengeName !== "WEB_AUTHN" || !options) {
    throw new AuthError("Für diesen Namen ist noch kein Passkey eingerichtet. Bitte mit Passwort anmelden.");
  }
  const credential = await faceId(() => navigator.credentials.get({ publicKey: requestOptions(JSON.parse(options) as RequestOptionsJSON) }));
  const data = await inSession(() =>
    cognito<AuthResponse>(config, "RespondToAuthChallenge", {
      ChallengeName: "WEB_AUTHN",
      ClientId: config.userPoolClientId,
      Session: start.Session,
      ChallengeResponses: { USERNAME: name, CREDENTIAL: JSON.stringify(authenticationJSON(credential)) },
    }),
  );
  const step = await nextStep(config, name, data);
  if (step.kind === "done") rememberUser(name);
  return step;
}

export interface Passkey {
  id: string;
  name: string;
  created: string;
}

async function signedInToken(config: AppConfig): Promise<string> {
  const token = await accessToken(config);
  if (!token) throw new AuthError("Nicht angemeldet");
  return token;
}

/** Passkeys des angemeldeten Nutzers. */
export async function listPasskeys(config: AppConfig): Promise<Passkey[]> {
  const data = await cognito<{ Credentials?: { CredentialId: string; FriendlyCredentialName?: string; CreatedAt?: number }[] }>(
    config,
    "ListWebAuthnCredentials",
    { AccessToken: await signedInToken(config) },
  );
  return (data.Credentials ?? []).map((c) => ({
    id: c.CredentialId,
    name: c.FriendlyCredentialName || "Passkey",
    created: c.CreatedAt ? new Date(c.CreatedAt * 1000).toISOString() : "",
  }));
}

/** Neuen Passkey auf diesem Gerät anlegen (fragt Face ID ab). */
export async function addPasskey(config: AppConfig): Promise<void> {
  const token = await signedInToken(config);
  const start = await cognito<{ CredentialCreationOptions: CreationOptionsJSON }>(config, "StartWebAuthnRegistration", { AccessToken: token });
  const credential = await faceId(() => navigator.credentials.create({ publicKey: creationOptions(start.CredentialCreationOptions) }));
  await cognito(config, "CompleteWebAuthnRegistration", { AccessToken: token, Credential: registrationJSON(credential) });
  const name = userName();
  if (name) rememberUser(name);
}

export async function deletePasskey(config: AppConfig, id: string): Promise<void> {
  await cognito(config, "DeleteWebAuthnCredential", { AccessToken: await signedInToken(config), CredentialId: id });
}

export function logout(): void {
  // Cookie löschen und Token widerrufen; keepalive, weil die Seite gleich neu lädt
  if (readTokens()?.cookie) {
    void fetch(`${AUTH_BASE}/logout`, { method: "POST", headers: AUTH_HEADERS, credentials: "same-origin", keepalive: true }).catch(() => undefined);
  }
  writeTokens(null);
  window.location.reload();
}

/**
 * Meldet auf allen Geräten ab: Cognito macht alle Refresh-Tokens des Nutzers ungültig (GlobalSignOut).
 * Andere Geräte fliegen spätestens nach einer Stunde raus, wenn ihr Access-Token abläuft.
 */
export async function signOutEverywhere(config: AppConfig): Promise<void> {
  const token = await accessToken(config, { force: true });
  if (token) await cognito(config, "GlobalSignOut", { AccessToken: token });
  logout();
}

export function isLoggedIn(): boolean {
  return readTokens() !== null;
}

let refreshing: Promise<string | null> | null = null;

async function refresh(config: AppConfig, tokens: Tokens): Promise<string | null> {
  if (tokens.cookie) return refreshFromCookie(tokens);
  try {
    const result = await initiateAuth(config, "REFRESH_TOKEN_AUTH", { REFRESH_TOKEN: tokens.refresh_token ?? "" });
    // Alte Anmeldung: Refresh-Token bei der Gelegenheit ins Cookie umziehen
    const fresh = await moveRefreshToCookie(toTokens(result, tokens.refresh_token));
    writeTokens(fresh);
    return fresh.access_token;
  } catch (err) {
    // Nur ausloggen, wenn Cognito den Refresh-Token ablehnt. Ein Funkloch wirft niemanden raus.
    if (err instanceof AuthError) {
      writeTokens(null);
      return null;
    }
    throw err;
  }
}

/** Gültiges Access-Token, bei Bedarf erneuert. Gleichzeitige Aufrufe teilen sich eine Erneuerung. */
export async function accessToken(config: AppConfig, { force = false } = {}): Promise<string | null> {
  const tokens = readTokens();
  if (!tokens) return null;
  if (!force && tokens.expires_at - Date.now() > 5 * 60_000) return tokens.access_token;
  if (!tokens.refresh_token && !tokens.cookie) {
    writeTokens(null);
    return null;
  }
  refreshing ??= refresh(config, tokens).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Gültiges ID-Token. Die To-Do-API liest den Benutzernamen aus `cognito:username`, das steht nur im ID-Token. */
export async function idToken(config: AppConfig, { force = false } = {}): Promise<string | null> {
  if (!(await accessToken(config, { force }))) return null;
  return readTokens()?.id_token ?? null;
}

/** ID-Token ohne Erneuerung, für Anfragen beim Schließen der App (keepalive), die nicht warten können. */
export function storedIdToken(): string | null {
  return readTokens()?.id_token ?? null;
}

function idClaims(): Record<string, unknown> | null {
  const token = readTokens()?.id_token;
  if (!token) return null;
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

/** Cognito-Gruppen des angemeldeten Kontos (= Rollen, siehe rollen.json). Leer heißt: darf alles. */
export function userGroups(): string[] {
  const groups = idClaims()?.["cognito:groups"];
  return Array.isArray(groups) ? groups.map(String) : [];
}

export function userName(): string | null {
  const tokens = readTokens();
  if (!tokens) return null;
  try {
    const payload = JSON.parse(atob(tokens.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.username ?? null;
  } catch {
    return null;
  }
}
