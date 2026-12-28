import { useEffect, useState } from "react";

import { AuthenticatorSetup } from "./Authenticator";
import { Gruppe, Seite, Zeile } from "./Einstellungsliste";
import {
  addPasskey,
  deletePasskey,
  finishAuthenticatorSetup,
  hasAuthenticator,
  listPasskeys,
  logout,
  signOutEverywhere,
  startAuthenticatorSetup,
  userName,
  type AppConfig,
  type Passkey,
} from "./auth";
import { platformAuthenticator } from "./webauthn";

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
      <p>
        {active === null && "Stand wird geladen …"}
        {active === true && (done ? "Eingerichtet. Ab der nächsten Anmeldung fragt Quarto nach dem Code." : "Eingerichtet. Beim Anmelden mit Passwort fragt Quarto nach dem Code aus deiner Authenticator-App.")}
        {active === false &&
          "Noch nicht eingerichtet. Quarto verlangt bei der nächsten Anmeldung einen Code aus einer Authenticator-App. Richte sie am besten jetzt ein."}
      </p>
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

/** Passkeys: Anmeldung mit Face ID statt Passwort und Code. Einer pro Gerät, über iCloud auch auf dem Mac. */
function Passkeys({ config }: { config: AppConfig }) {
  const [keys, setKeys] = useState<Passkey[] | null>(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () =>
    listPasskeys(config)
      .then(setKeys)
      .catch((err) => setError(message(err)));
  useEffect(() => {
    void platformAuthenticator().then(setSupported);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  }

  return (
    <>
      <p>
        {keys === null && "Stand wird geladen …"}
        {keys?.length === 0 && "Anmelden ohne Passwort und ohne Code. Der Passkey liegt im iCloud-Schlüsselbund und gilt damit auch auf deinem Mac."}
        {keys && keys.length > 0 && "Eingerichtet. Passwort und Code funktionieren weiter als Rückfallweg."}
      </p>
      {keys && keys.length > 0 && (
        <div className="passkey-list">
          {keys.map((k) => (
            <div key={k.id} className="passkey-row">
              <i className="bi bi-person-bounding-box" />
              <span>{k.name}</span>
              <span className="mono muted">{k.created ? new Date(k.created).toLocaleDateString("de-DE") : ""}</span>
              <button type="button" className="link-btn small" disabled={busy} onClick={() => void act(() => deletePasskey(config, k.id))}>
                Entfernen
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="actions start">
        {supported ? (
          <button type="button" className={keys?.length === 0 ? "btn primary" : "btn"} disabled={busy} onClick={() => void act(() => addPasskey(config))}>
            <i className="bi bi-person-bounding-box" /> {keys?.length ? "Weiteren Passkey anlegen" : "Passkey mit Face ID anlegen"}
          </button>
        ) : (
          <span className="muted small">Auf diesem Gerät gibt es kein Face ID oder Touch ID für Passkeys.</span>
        )}
      </div>
      {error && <div className="error small">{error}</div>}
    </>
  );
}

/** Zeile in den Einstellungen jedes Bereichs, öffnet die Seite Anmeldung unter `basis`. */
export function AnmeldungGruppe({ basis }: { basis: string }) {
  return (
    <Gruppe titel="Quarto">
      <Zeile icon="bi-shield-lock" titel="Konto und Anmeldung" text="Face ID, Zwei-Faktor, Abmelden" href={`${basis}/anmeldung`} />
    </Gruppe>
  );
}

/** Alles rund um den Login: Passkeys, Zwei-Faktor, Abmelden und „Überall abmelden“, wenn ein Gerät verloren gegangen ist. */
export function Anmeldung({ config, zurueck }: { config: AppConfig; zurueck: string }) {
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
    <Seite titel="Anmeldung" zurueck={zurueck}>
      <Gruppe titel="Face ID">
        <div className="es-inhalt">
          <Passkeys config={config} />
        </div>
      </Gruppe>
      <Gruppe titel="Zwei-Faktor">
        <div className="es-inhalt">
          <ZweiFaktor config={config} />
        </div>
      </Gruppe>
      <Gruppe titel="Abmelden">
        <Zeile icon="bi-box-arrow-right" titel="Hier abmelden" text={`Angemeldet als ${userName() ?? "unbekannt"}`} onClick={() => logout()} />
        {asking ? (
          <div className="es-inhalt">
            <p>Meldet dich auf allen Geräten ab, auch auf diesem. Andere Geräte fliegen spätestens nach einer Stunde raus. Siri-Kurzbefehle laufen weiter, bis du unter Siri einen neuen Schlüssel erzeugst.</p>
            {error && <div className="error small">{error}</div>}
            <div className="actions">
              <button type="button" className="btn danger" disabled={busy} onClick={() => void everywhere()}>
                {busy ? "Melde ab …" : "Ja, überall abmelden"}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setAsking(false)}>
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <Zeile icon="bi-phone" titel="Überall abmelden" text="Zum Beispiel, wenn ein Handy weg ist" onClick={() => setAsking(true)} />
        )}
      </Gruppe>
    </Seite>
  );
}
