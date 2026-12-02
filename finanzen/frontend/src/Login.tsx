import { useState, type FormEvent } from "react";

import { login, type AppConfig } from "./auth";

/** Login mit dem Quarto-Konto: Name und Passwort, danach bleibt man ein Jahr angemeldet. */
export function Login({ config, onDone }: { config: AppConfig; onDone: () => void }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(config, name, password);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={(e) => void submit(e)}>
        <div className="brand">
          <img src="/logo-64.png" alt="" width="18" height="18" />
          Quarto · Finanzen
        </div>
        <label className="field">
          <span>Name</span>
          <input
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Passwort</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? "Anmelden …" : "Anmelden"}
        </button>
      </form>
    </div>
  );
}
