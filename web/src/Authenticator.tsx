import { useState, type FormEvent } from "react";

import { otpauthUrl } from "./auth";
import { Qr } from "./Qr";

/** Geheimnis in Vierergruppen, damit man es zur Not abtippen kann. */
function grouped(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Einrichtung einer Authenticator-App: QR-Code (für ein anderes Gerät), Link (für dieses iPhone)
 * und das Geheimnis zum Abtippen. Danach den ersten Code bestätigen.
 */
export function AuthenticatorSetup({
  username,
  secret,
  onConfirm,
  busy,
}: {
  username: string;
  secret: string;
  onConfirm: (code: string) => void;
  busy: boolean;
}) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const url = otpauthUrl(username, secret);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onConfirm(code);
  };
  return (
    <div className="mfa-setup">
      <ol className="small steps">
        <li>
          Auf diesem iPhone <a href={url}>hier tippen</a>, dann übernimmt iOS den Code in die Passwörter-App. Oder den QR-Code mit Google
          Authenticator, 1Password oder einer anderen Authenticator-App scannen.
        </li>
        <li>Den 6-stelligen Code aus der App hier eingeben.</li>
      </ol>
      <Qr text={url} />
      <div className="keybox">
        <span className="mono key">{grouped(secret)}</span>
        <button
          type="button"
          className="btn"
          onClick={() =>
            navigator.clipboard
              .writeText(secret)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? "Kopiert" : "Kopieren"}
        </button>
      </div>
      <form className="mfa-code" onSubmit={submit}>
        <CodeInput value={code} onChange={setCode} />
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Prüfe …" : "Bestätigen"}
        </button>
      </form>
    </div>
  );
}

/** Eingabefeld für den 6-stelligen Code: Ziffern-Tastatur, iOS schlägt den Code aus den Passwörtern vor. */
export function CodeInput({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <input
      className="code-input mono"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]*"
      maxLength={7}
      placeholder="123456"
      aria-label="6-stelliger Code"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required
      autoFocus
    />
  );
}
