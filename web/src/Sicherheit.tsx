import { useEffect, useState } from "react";

import { AuthenticatorSetup } from "./Authenticator";
import { finishAuthenticatorSetup, hasAuthenticator, signOutEverywhere, startAuthenticatorSetup, userName, type AppConfig } from "./auth";

function message(err: unknown): string {
  return err instanceof TypeError ? "Kein Netz, bitte später noch einmal" : String((err as Error).message ?? err);
}

/** Zwei-Faktor: Stand anzeigen, Authenticator-App einrichten oder auf ein neues Handy umziehen. */
function ZweiFaktor({ config }: { config: AppConfig }) {
  const [active, setActive] = useState<boolean | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    hasAuthenticator(config)
      .then(setActive)
      .catch(() => setActive(null));
  }, [config]);

  async function start() {
    setBusy(true);
    setError("");
    try {
      setSecret(await startAuthenticatorSetup(config));
      setDone(false);
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  }

  async function confirm(code: string) {
    setBusy(true);
    setError("");
    try {
      await finishAuthenticatorSetup(config, code);
      setSecret(null);
      setActive(true);
      setDone(true);
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  }

  return (
    <>
      <div className="muted small">
        {active === null && "Zwei-Faktor: Stand wird geladen …"}
        {active === true && (done ? "Eingerichtet. Ab der nächsten Anmeldung fragt Quarto nach dem Code." : "Zwei-Faktor ist eingerichtet: Beim Anmelden fragt Quarto nach dem Code aus deiner Authenticator-App.")}
        {active === false &&
          "Zwei-Faktor ist noch nicht eingerichtet. Quarto verlangt bei der nächsten Anmeldung einen Code aus einer Authenticator-App. Richte sie am besten jetzt ein."}
      </div>
      {secret ? (
        <AuthenticatorSetup username={userName() ?? "quarto"} secret={secret} busy={busy} onConfirm={(c) => void confirm(c)} />
      ) : (
        <div className="actions start">
          <button type="button" className={active === false ? "btn primary" : "btn"} disabled={busy} onClick={() => void start()}>
            <i className="bi bi-shield-check" /> {active ? "Neues Handy einrichten" : "Authenticator-App einrichten"}
          </button>
        </div>
      )}
      {error && <div className="error small">{error}</div>}
    </>
  );
}

/** Einstellungen rund um den Login: Zwei-Faktor und „Überall abmelden“, wenn ein Gerät verloren gegangen ist. */
export function Sicherheit({ config }: { config: AppConfig }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function everywhere() {
    setBusy(true);
    setError("");
    try {
      await signOutEverywhere(config);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div className="demand-head">
        <i className="bi bi-shield-lock" />
        <span>Sicherheit</span>
      </div>
      <ZweiFaktor config={config} />
      <hr className="sep" />
      <div className="muted small">
        Damit meldest du dich auf allen Geräten ab, auch auf diesem. Andere Geräte fliegen spätestens nach einer Stunde raus. Gedacht für ein verlorenes
        Handy. Siri-Kurzbefehle laufen mit eigenem Schlüssel weiter, den erneuerst du beim Siri-Kurzbefehl.
      </div>
      {error && <div className="error small">{error}</div>}
      <div className="actions start">
        {asking ? (
          <>
            <button type="button" className="btn danger" disabled={busy} onClick={() => void everywhere()}>
              {busy ? "Melde ab …" : "Ja, überall abmelden"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setAsking(false)}>
              Abbrechen
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={() => setAsking(true)}>
            <i className="bi bi-box-arrow-right" /> Auf allen Geräten abmelden
          </button>
        )}
      </div>
    </div>
  );
}
