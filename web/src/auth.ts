/**
 * Login über den gemeinsamen User Pool von Quarto: Name und Passwort direkt an Cognito
 * (USER_PASSWORD_AUTH), Refresh-Token 365 Tage. So bleibt man als App auf dem Homescreen
 * dauerhaft angemeldet, ohne Weiterleitung auf eine fremde Login-Seite.
 */

export interface AppConfig {
  region: string;
  userPoolClientId: string;
}

interface Tokens {
  access_token: string;
  id_token: string;
  refresh_token?: string;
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
  NotAuthorizedException: "Name oder Passwort falsch",
  UserNotFoundException: "Name oder Passwort falsch",
  PasswordResetRequiredException: "Passwort muss zurückgesetzt werden",
  TooManyRequestsException: "Zu viele Versuche, bitte kurz warten",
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

async function initiateAuth(config: AppConfig, flow: string, params: Record<string, string>): Promise<AuthResult> {
  const data = await cognito<{ AuthenticationResult?: AuthResult; ChallengeName?: string }>(config, "InitiateAuth", {
    AuthFlow: flow,
    ClientId: config.userPoolClientId,
    AuthParameters: params,
  });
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

/** Login mit Name und Passwort. Wirft AuthError mit lesbarer Meldung. */
export async function login(config: AppConfig, username: string, password: string): Promise<void> {
  const result = await initiateAuth(config, "USER_PASSWORD_AUTH", { USERNAME: username.trim(), PASSWORD: password });
  writeTokens(toTokens(result));
}

export function logout(): void {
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
  try {
    const result = await initiateAuth(config, "REFRESH_TOKEN_AUTH", { REFRESH_TOKEN: tokens.refresh_token ?? "" });
    const fresh = toTokens(result, tokens.refresh_token);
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
  if (!tokens.refresh_token) {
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
