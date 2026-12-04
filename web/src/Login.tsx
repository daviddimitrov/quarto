import { useEffect, useState, type FormEvent } from "react";

import { CodeInput, AuthenticatorSetup } from "./Authenticator";
import { confirmLoginCode, confirmLoginSetup, lastUser, login, loginWithPasskey, setNewPassword, type AppConfig, type LoginStep } from "./auth";
import { platformAuthenticator } from "./webauthn";

/**
 * Login mit dem Quarto-Konto: Name und Passwort, dann der Code aus der Authenticator-App.
 * Wer noch keine App eingerichtet hat, richtet sie hier ein. Danach bleibt man ein Jahr angemeldet.
 */
export function Login({ config, onDone }: { config: AppConfig; onDone: () => void }) {
  const [name, setName] = useState(lastUser);
  const [passkey, setPasskey] = useState(false);
  useEffect(() => {
    void platformAuthenticator().then(setPasskey);
  }, []);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPasswordValue] = useState("");
  const [step, setStep] = useState<LoginStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (next: () => Promise<LoginStep>) => {
    setBusy(true);
    setError(null);
    try {
      const result = await next();
      if (result.kind === "done") {
        onDone();
        return;
      }
      setStep(result);
      setCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    void run(() => login(config, name, password));
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (step?.kind === "code") void run(() => confirmLoginCode(config, step, code));
  };

  const submitNewPassword = (e: FormEvent) => {
    e.preventDefault();
    if (step?.kind === "password") void run(() => setNewPassword(config, step, newPassword));
  };

  const restart = () => {
    setStep(null);
    setError(null);
    setPassword("");
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="brand">
          <img src="/logo-64.png" alt="" width="18" height="18" />
          Quarto
        </div>

        {!step && (
          <form onSubmit={submitPassword}>
            <label className="field">
              <span>Name</span>
              <input autoComplete="username" autoCapitalize="none" autoCorrect="off" value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            <label className="field">
              <span>Passwort</span>
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            {error && <p className="error">{error}</p>}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Anmelden …" : "Anmelden"}
            </button>
            {passkey && (
              <button type="button" className="btn passkey-btn" disabled={busy} onClick={() => void run(() => loginWithPasskey(config, name))}>
                <i className="bi bi-person-bounding-box" /> Mit Face ID anmelden
              </button>
            )}
          </form>
        )}

        {step?.kind === "code" && (
          <form onSubmit={submitCode}>
            <p className="muted small">Code aus deiner Authenticator-App</p>
            <CodeInput value={code} onChange={setCode} />
            {error && <p className="error">{error}</p>}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Prüfe …" : "Anmelden"}
            </button>
            <button type="button" className="link-btn small" onClick={restart}>
              Zurück
            </button>
          </form>
        )}

        {step?.kind === "password" && (
          <form onSubmit={submitNewPassword}>
            <p className="small">
              <b>Willkommen!</b> Vergib jetzt ein eigenes Passwort statt des vorläufigen aus der Mail. Mindestens 10 Zeichen.
            </p>
            {/* Name für den Passwort-Manager, damit er das neue Passwort dem richtigen Konto zuordnet */}
            <input type="text" autoComplete="username" value={step.username} readOnly hidden />
            <label className="field">
              <span>Neues Passwort</span>
              <input type="password" autoComplete="new-password" minLength={10} value={newPassword} onChange={(e) => setNewPasswordValue(e.target.value)} required />
            </label>
            {error && <p className="error">{error}</p>}
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Speichere …" : "Weiter"}
            </button>
            <button type="button" className="link-btn small" onClick={restart}>
              Zurück
            </button>
          </form>
        )}

        {step?.kind === "setup" && (
          <>
            <p className="small">
              <b>Zwei-Faktor einrichten.</b> Quarto verlangt jetzt zusätzlich zum Passwort einen Code aus einer Authenticator-App. Das geht einmal,
              danach fragt die App nur bei einer neuen Anmeldung.
            </p>
            <AuthenticatorSetup username={step.username} secret={step.secret} busy={busy} onConfirm={(c) => void run(() => confirmLoginSetup(config, step, c))} />
            {error && <p className="error">{error}</p>}
            <button type="button" className="link-btn small" onClick={restart}>
              Zurück
            </button>
          </>
        )}
      </div>
    </div>
  );
}
