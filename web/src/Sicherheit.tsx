import { useState } from "react";

import { signOutEverywhere, type AppConfig } from "./auth";

/** Einstellungen rund um den Login: „Überall abmelden“, wenn ein Gerät verloren gegangen ist. */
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
      setError(err instanceof TypeError ? "Kein Netz, bitte später noch einmal" : String((err as Error).message ?? err));
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div className="demand-head">
        <i className="bi bi-shield-lock" />
        <span>Sicherheit</span>
      </div>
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
