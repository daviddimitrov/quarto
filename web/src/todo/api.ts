/** Zugriff auf die To-Do-API über CloudFront (`/api/todo/…`, das Präfix schneidet CloudFront ab). */

import { idToken, logout, storedIdToken, type AppConfig } from "../auth";
import type { AufbruchPlan } from "./logic";
import type { DoneItem, Kontext, Profile, Task } from "./types";

export const TODO_BASE = "/api/todo";

/** Aktionen, die wie in der bisherigen App erst nach Ablauf von Rückgängig an den Server gehen. */
export type TaskAction = "done" | "not-today" | "to-today" | "tomorrow" | "next-week";

const ACTION_PATH: Record<TaskAction, string> = {
  done: "done",
  "not-today": "today",
  "to-today": "today",
  tomorrow: "tomorrow",
  "next-week": "next-week",
};

const USER_KEY = "quarto.todo.user";

// IDs kommen vom Server oder aus dem Speicher und landen im Pfad: nur erwartete Zeichen zulassen
const SAFE_ID = /^[\w-]{1,64}$/;

export function safeId(id: string): string {
  if (!SAFE_ID.test(id)) throw new ApiError(400, `Ungültige ID ${JSON.stringify(id).slice(0, 40)}`);
  return encodeURIComponent(id);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class TodoApi {
  private userId: string | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly name: () => string | null,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    const token = await idToken(this.config, { force: !retry });
    if (!token) {
      logout();
      throw new ApiError(401, "Nicht angemeldet");
    }
    const res = await fetch(TODO_BASE + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // Einmal mit frischem Token versuchen, danach abmelden
    if (res.status === 401 && retry) return this.request<T>(method, path, body, false);
    if (res.status === 401) logout();
    if (!res.ok) throw new ApiError(res.status, `${method} ${path}: ${res.status}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Interne Nutzer-ID zum Benutzernamen, wird gemerkt. */
  async user(): Promise<string> {
    if (this.userId) return this.userId;
    const name = this.name() ?? "";
    try {
      const saved = JSON.parse(storage()?.getItem(USER_KEY) ?? "null") as { name: string; id: string } | null;
      if (saved && saved.name === name && SAFE_ID.test(saved.id)) {
        this.userId = saved.id;
        return saved.id;
      }
    } catch {
      /* kaputter Eintrag, neu holen */
    }
    const user = await this.request<{ id: string | number }>("GET", `/user?user_name=${encodeURIComponent(name)}`);
    this.userId = safeId(String(user.id));
    try {
      storage()?.setItem(USER_KEY, JSON.stringify({ name, id: this.userId }));
    } catch {
      /* ohne Speicher wird die ID beim nächsten Start neu geholt */
    }
    return this.userId;
  }

  private async userPath(path: string): Promise<string> {
    return `/user/${safeId(await this.user())}${path}`;
  }

  async today(): Promise<Task[]> {
    return this.request<Task[]>("GET", await this.userPath("/tasks/today?kontext=alle"));
  }

  /** Einmaliges ohne Heute-Markierung (Einmalig), Privat und Arbeit. */
  async long(): Promise<Task[]> {
    return this.request<Task[]>("GET", await this.userPath("/tasks/long?kontext=alle"));
  }

  /** Alle Aufgaben, hier nur für die Evergreens gebraucht. Arbeitsvorlagen liefert „alle“ nur werktags. */
  async evergreens(): Promise<Task[]> {
    const all = await this.request<Task[]>("GET", await this.userPath("/tasks?kontext=alle"));
    return all.filter((t) => t.evergreen);
  }

  /** Alle: wiederkehrende Aufgaben und Evergreens eines Kontexts, ohne Einmaliges. */
  async all(kontext: Kontext): Promise<Task[]> {
    return this.request<Task[]>("GET", await this.userPath(`/tasks?kontext=${kontext === "arbeit" ? "arbeit" : "privat"}`));
  }

  async replacements(exclude: string): Promise<Task[]> {
    return this.request<Task[]>("GET", await this.userPath(`/tasks/replacements?exclude=${safeId(exclude)}`));
  }

  async aufbruch(): Promise<{ plan: AufbruchPlan | null }> {
    return this.request<{ plan: AufbruchPlan | null }>("GET", await this.userPath("/aufbruch"));
  }

  async createTask(body: Partial<Task> | Record<string, unknown>): Promise<void> {
    await this.request("POST", "/task", { user_id: await this.user(), ...body });
  }

  async deleteTask(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/task/${safeId(id)}`));
  }

  async done(): Promise<DoneItem[]> {
    return this.request<DoneItem[]>("GET", await this.userPath("/tasks/done"));
  }

  async profile(): Promise<Profile> {
    return this.request<Profile>("GET", await this.userPath("/profile"));
  }

  async action(action: TaskAction, id: string): Promise<void> {
    await this.request("PATCH", await this.userPath(`/task/${safeId(id)}/${ACTION_PATH[action]}`));
  }

  async putTask(id: string, body: Partial<Task>): Promise<void> {
    await this.request("PUT", await this.userPath(`/task/${safeId(id)}`), body);
  }

  /** Beim Schließen der App: sofort und mit keepalive, damit der Request das Schließen überlebt. */
  sendOnClose(action: TaskAction, id: string): boolean {
    const token = storedIdToken();
    if (!token || !this.userId || !SAFE_ID.test(id)) return false;
    void fetch(`${TODO_BASE}/user/${safeId(this.userId)}/task/${safeId(id)}/${ACTION_PATH[action]}`, {
      method: "PATCH",
      keepalive: true,
      headers: { authorization: `Bearer ${token}` },
    }).catch(() => undefined);
    return true;
  }
}
