import { idToken, logout, type AppConfig } from "../auth";
import type { Plan } from "./logic";

export class AssistentError extends Error {}

/** Fragt den Assistenten. Ausgeführt wird nichts, das macht die App nach der Bestätigung selbst. */
export class AssistentApi {
  constructor(private readonly config: AppConfig) {}

  async plan(text: string, kontext: unknown): Promise<Plan> {
    const send = async (token: string) => {
      try {
        return await fetch("/api/assistent/plan", {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ text, ...(kontext as object) }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new AssistentError("Keine Verbindung. Der Assistent geht nur mit Netz.");
      }
    };
    let token = await idToken(this.config);
    if (!token) {
      logout();
      throw new AssistentError("Anmeldung erforderlich");
    }
    let res = await send(token);
    if (res.status === 401) {
      token = await idToken(this.config, { force: true });
      if (token) res = await send(token);
      if (!token || res.status === 401) {
        logout();
        throw new AssistentError("Anmeldung abgelaufen");
      }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new AssistentError(data.error ?? `Das hat nicht geklappt (${res.status}).`);
    return data as Plan;
  }
}
