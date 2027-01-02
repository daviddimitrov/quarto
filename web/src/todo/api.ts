/** Zugriff auf die To-Do-API über CloudFront (`/api/todo/…`, das Präfix schneidet CloudFront ab). */

import type { AuszeitBody } from "./auszeit";
import { AuthError, idToken, logout, storedIdToken, type AppConfig } from "../auth";
import type { AufbruchPlan } from "./logic";
import type { Glueck } from "./gluecksmomente";
import type { Bauchtagebuch } from "./bauchtagebuch";
import type { FitnessData, Training, Uebung } from "./fitness";
import type { Tagebuch, Werte } from "./tagebuch";
import type { Plan, Termine } from "./morgen";
import type { Ticket } from "./tickets";
import type { Ort } from "./wetter";
import type { AufbruchData, Bestellung, DateData, DateEvent, DatePunkt, DoneItem, GiftData, GiftIdea, GiftPerson, GiftTermin, Kind, KinderData, KindKontakt, KindPatch, Kontext, Media, MediaSearchResult, PersonFelder, Profile, PushEinstellungen, RetroAntworten, RetroData, RetroGespraech, Season, Task, TaskPatch } from "./types";

export const TODO_BASE = "/api/todo";
/** Länger als das Lambda-Limit (25 s) warten lohnt nicht, dann gilt die Anfrage als offline. */
const TIMEOUT_MS = 30_000;

/** Aktionen, die wie in der bisherigen App erst nach Ablauf von Rückgängig an den Server gehen. */
export type TaskAction = "done" | "undone" | "yesterday" | "not-today" | "to-today" | "tomorrow" | "next-week";

const ACTION_PATH: Record<TaskAction, string> = {
  done: "done",
  undone: "done",
  yesterday: "done",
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

/** Kein Netz (oder keine Antwort): die Änderung bleibt in der Warteschlange und geht später raus. */
export class OfflineError extends Error {
  constructor() {
    super("Keine Verbindung");
  }
}

/** Ziel von Auf heute/Nicht heute, damit ein wiederholter Versuch nichts umschaltet. */
function actionBody(action: TaskAction, op: string): Record<string, unknown> {
  if (action === "to-today") return { op, today: 1 };
  if (action === "not-today") return { op, today: 0 };
  if (action === "undone") return { op, undone: true };
  if (action === "yesterday") return { op, yesterday: true };
  return { op };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Meldung des Servers (`{"message": …}`), wenn es eine gab. Wird so angezeigt. */
    readonly serverMessage: string | null = null,
  ) {
    super(message);
  }
}

/** Text für die Oberfläche: die Meldung des Servers, sonst der Ersatz. */
export function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.serverMessage ? err.serverMessage : fallback;
}

export interface PlantaResult {
  faellig?: number | null;
  neu?: number;
  entfernt?: number;
}

function serverMessage(text: string): string | null {
  try {
    const m = (JSON.parse(text) as { message?: unknown } | null)?.message;
    return typeof m === "string" ? m : null;
  } catch {
    return null;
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
    readonly config: AppConfig,
    private readonly name: () => string | null,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    let token: string | null;
    try {
      token = await idToken(this.config, { force: !retry });
    } catch (err) {
      // Cognito nicht erreichbar: wie jede andere Anfrage ohne Netz behandeln
      if (err instanceof AuthError) throw err;
      throw new OfflineError();
    }
    if (!token) {
      logout();
      throw new ApiError(401, "Nicht angemeldet");
    }
    let res: Response;
    try {
      res = await fetch(TODO_BASE + path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new OfflineError();
    }
    // Einmal mit frischem Token versuchen, danach abmelden
    if (res.status === 401 && retry) return this.request<T>(method, path, body, false);
    if (res.status === 401) logout();
    const text = await res.text();
    if (!res.ok) throw new ApiError(res.status, `${method} ${path}: ${res.status}`, serverMessage(text));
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

  /** Einmaliges ohne Heute-Markierung (Einmalig). „alle“ lässt gerade Pausiertes weg. */
  async long(kontext: Kontext | "alle" = "alle"): Promise<Task[]> {
    return this.request<Task[]>("GET", await this.userPath(`/tasks/long?kontext=${kontext}`));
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

  async createTask(body: Partial<Task> | Record<string, unknown>): Promise<{ task: Task }> {
    return this.request("POST", "/task", { user_id: await this.user(), ...body });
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

  /** `op` macht die Aktion wiederholbar: der Server führt dieselbe Kennung nur einmal aus. */
  async action(action: TaskAction, id: string, op: string): Promise<void> {
    await this.request("PATCH", await this.userPath(`/task/${safeId(id)}/${ACTION_PATH[action]}`), actionBody(action, op));
  }

  async putTask(id: string, body: TaskPatch): Promise<void> {
    await this.request("PUT", await this.userPath(`/task/${safeId(id)}`), body);
  }

  // ---------- Konto ----------

  async putProfile(body: { dailyLimit: number; maxLimit: number; abendAb?: string; ort?: Ort | null }): Promise<Profile> {
    return this.request<Profile>("PUT", await this.userPath("/profile"), body);
  }

  /** Setzt oder beendet (null) Urlaub und Reise. Was fehlt, bleibt. */
  async setAuszeit(body: AuszeitBody): Promise<Profile> {
    return this.request<Profile>("PUT", await this.userPath("/auszeit"), body);
  }

  async redistribute(): Promise<{ moved: number; until: string | null }> {
    return this.request("POST", await this.userPath("/redistribute"));
  }

  async planta(action: "connect" | "sync" | "disconnect", code?: string): Promise<PlantaResult | null> {
    if (action === "connect") return this.request("POST", await this.userPath("/planta"), { code });
    if (action === "sync") return this.request("POST", await this.userPath("/planta/sync"));
    return this.request("DELETE", await this.userPath("/planta"));
  }

  async quickKey(): Promise<{ key: string }> {
    return this.request("POST", await this.userPath("/quick-key"));
  }

  // ---------- Mitteilungen ----------

  async pushKey(): Promise<{ publicKey: string }> {
    return this.request("GET", "/push/key");
  }

  async subscribePush(subscription: unknown): Promise<void> {
    await this.request("POST", await this.userPath("/push"), { subscription });
  }

  async unsubscribePush(endpoint: string): Promise<void> {
    await this.request("DELETE", await this.userPath("/push"), { endpoint });
  }

  async pushSettings(): Promise<PushEinstellungen> {
    return this.request("GET", await this.userPath("/push/settings"));
  }

  async putPushSettings(body: PushEinstellungen): Promise<PushEinstellungen> {
    return this.request("PUT", await this.userPath("/push/settings"), body);
  }

  async testPush(): Promise<{ sent: number }> {
    return this.request("POST", await this.userPath("/push/test"));
  }

  // ---------- Aufbruch ----------

  async aufbruchData(): Promise<AufbruchData> {
    return this.request<AufbruchData>("GET", await this.userPath("/aufbruch"));
  }

  async saveAufbruch(plan: AufbruchPlan | null): Promise<void> {
    await (plan ? this.request("PUT", await this.userPath("/aufbruch"), plan) : this.request("DELETE", await this.userPath("/aufbruch")));
  }

  // ---------- Glücksmomente ----------

  async glueck(): Promise<Glueck> {
    return this.request<Glueck>("GET", await this.userPath("/gluecksmomente"));
  }

  /** Eintragen (`text`, leer = „Heute nicht“) oder wählen (`stufe`). Antwort ist der neue Stand. */
  async saveGlueck(datum: string, body: { text: string } | { stufe: number }): Promise<Glueck> {
    return this.request<Glueck>("PUT", await this.userPath(`/gluecksmomente/${safeId(datum)}`), body);
  }

  // ---------- Tagebuch ----------

  async tagebuch(): Promise<Tagebuch> {
    return this.request<Tagebuch>("GET", await this.userPath("/tagebuch"));
  }

  async saveTagebuch(datum: string, werte: Werte): Promise<Tagebuch> {
    return this.request<Tagebuch>("PUT", await this.userPath(`/tagebuch/${safeId(datum)}`), werte);
  }

  /** Tagebuch aus- oder einschalten. */
  async tagebuchAus(aus: boolean): Promise<Tagebuch> {
    return this.request<Tagebuch>("PUT", await this.userPath("/tagebuch"), { aus });
  }

  // ---------- Bauchtagebuch ----------

  async bauch(): Promise<Bauchtagebuch> {
    return this.request<Bauchtagebuch>("GET", await this.userPath("/bauchtagebuch"));
  }

  async saveBauch(datum: string, werte: Werte): Promise<Bauchtagebuch> {
    return this.request<Bauchtagebuch>("PUT", await this.userPath(`/bauchtagebuch/${safeId(datum)}`), werte);
  }

  /** Plan speichern, das To-do vor einem Wechsel abhaken (`wechsel` = erster Tag der Phase) oder das Bauchtagebuch schalten. */
  async changeBauch(body: { plan: string } | { wechsel: string } | { aus: boolean }): Promise<Bauchtagebuch> {
    return this.request<Bauchtagebuch>("PUT", await this.userPath("/bauchtagebuch"), body);
  }

  // ---------- Bestellungen ----------

  async bestellungen(): Promise<Bestellung[]> {
    return this.request<Bestellung[]>("GET", await this.userPath("/bestellungen"));
  }

  async bestellungAntwort(id: string, antwort: "behalten" | "zurueck"): Promise<Bestellung[]> {
    return this.request<Bestellung[]>("PUT", await this.userPath(`/bestellungen/${safeId(id)}`), { antwort });
  }

  // ---------- Morgen planen ----------

  async plan(): Promise<Plan> {
    return this.request<Plan>("GET", await this.userPath("/morgen"));
  }

  async savePlan(datum: string, drin: string[]): Promise<Plan> {
    return this.request<Plan>("PUT", await this.userPath("/morgen"), { datum, drin });
  }

  /** Google-Termine von morgen oder heute. */
  async termine(tag: "morgen" | "heute" = "morgen"): Promise<Termine> {
    return this.request<Termine>("GET", await this.userPath("/morgen/termine" + (tag === "heute" ? "?tag=heute" : "")));
  }

  // ---------- Tickets ----------

  async tickets(): Promise<{ tickets: Ticket[] }> {
    return this.request("GET", await this.userPath("/tickets"));
  }

  async saveTicket(id: string | null, fields: Partial<Ticket>): Promise<Ticket> {
    if (!id) return this.request<Ticket>("POST", await this.userPath("/tickets"), fields);
    return this.request<Ticket>("PUT", await this.userPath(`/tickets/${safeId(id)}`), fields);
  }

  async deleteTicket(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/tickets/${safeId(id)}`));
  }

  // ---------- Kinder ----------

  async kinder(): Promise<KinderData> {
    return this.request<KinderData>("GET", await this.userPath("/kinder"));
  }

  async addKind(fields: Pick<Kind, "name" | "geburtstag" | "erwartet">): Promise<Kind> {
    return this.request<Kind>("POST", await this.userPath("/kinder"), fields);
  }

  async updateKind(id: string, patch: KindPatch): Promise<Kind> {
    return this.request<Kind>("PUT", await this.userPath(`/kinder/${safeId(id)}`), patch);
  }

  async deleteKind(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/kinder/${safeId(id)}`));
  }

  async saveKontakt(id: string | null, fields: Omit<KindKontakt, "id">): Promise<KindKontakt> {
    if (!id) return this.request<KindKontakt>("POST", await this.userPath("/kinder/kontakte"), fields);
    return this.request<KindKontakt>("PUT", await this.userPath(`/kinder/kontakte/${safeId(id)}`), fields);
  }

  async deleteKontakt(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/kinder/kontakte/${safeId(id)}`));
  }

  // ---------- Fitness ----------

  async fitness(): Promise<FitnessData> {
    return this.request<FitnessData>("GET", await this.userPath("/fitness"));
  }

  /** Ganzer Plan in der gezeigten Reihenfolge. */
  async saveFitnessPlan(uebungen: Uebung[]): Promise<FitnessData> {
    return this.request<FitnessData>("PUT", await this.userPath("/fitness/plan"), { uebungen });
  }

  /** `start` ist der Beginn, noch einmal Schicken ändert nichts. Der Server rechnet danach die Gewichte fürs nächste Mal aus. */
  async saveTraining(start: string, uebungen: Training["uebungen"]): Promise<FitnessData> {
    return this.request<FitnessData>("PUT", await this.userPath(`/fitness/trainings/${safeId(start)}`), { uebungen });
  }

  async deleteTraining(start: string): Promise<FitnessData> {
    return this.request<FitnessData>("DELETE", await this.userPath(`/fitness/trainings/${safeId(start)}`));
  }

  // ---------- Retro Romantico ----------

  async retro(): Promise<RetroData> {
    return this.request<RetroData>("GET", await this.userPath("/retro"));
  }

  async retroWochen(wochen: number): Promise<RetroData> {
    return this.request<RetroData>("PUT", await this.userPath("/retro"), { wochen });
  }

  /** Eigene Antworten, als Entwurf oder fertig. */
  async retroAntworten(nr: number, antworten: RetroAntworten, fertig: boolean): Promise<RetroData> {
    return this.request<RetroData>("PUT", await this.userPath("/retro/antworten"), { nr, antworten, fertig });
  }

  /** Stand des gemeinsamen Teils. `fertig` schließt die Retro ab. */
  async retroGespraech(nr: number, gespraech: RetroGespraech, fertig: boolean): Promise<RetroData> {
    return this.request<RetroData>("PUT", await this.userPath("/retro/gespraech"), { nr, gespraech, fertig });
  }

  // ---------- Date Nights ----------

  async dates(): Promise<DateData> {
    return this.request<DateData>("GET", await this.userPath("/dates"));
  }

  /** Abhaken oder zurücknehmen. Antwort ist der neue Stand. */
  async setDate(punkt: DatePunkt, monat: string, erledigt: boolean): Promise<DateData> {
    return this.request<DateData>("PUT", await this.userPath(`/dates/punkte/${punkt}`), { monat, erledigt });
  }

  async saveDateEvent(id: string | null, fields: Omit<DateEvent, "id">): Promise<DateEvent> {
    if (!id) return this.request<DateEvent>("POST", await this.userPath("/dates/events"), fields);
    return this.request<DateEvent>("PUT", await this.userPath(`/dates/events/${safeId(id)}`), fields);
  }

  async deleteDateEvent(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/dates/events/${safeId(id)}`));
  }

  // ---------- Geschenke ----------

  async gifts(): Promise<GiftData> {
    return this.request<GiftData>("GET", await this.userPath("/geschenke"));
  }

  async savePerson(id: string | null, fields: PersonFelder): Promise<GiftPerson> {
    if (!id) return this.request<GiftPerson>("POST", await this.userPath("/geschenke/personen"), fields);
    return this.request<GiftPerson>("PUT", await this.userPath(`/geschenke/personen/${safeId(id)}`), fields);
  }

  async deletePerson(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/geschenke/personen/${safeId(id)}`));
  }

  async addIdea(personId: string, fields: Pick<GiftIdea, "name"> & Partial<Pick<GiftIdea, "link" | "notiz">>): Promise<GiftIdea> {
    return this.request<GiftIdea>("POST", await this.userPath(`/geschenke/personen/${safeId(personId)}/ideen`), fields);
  }

  async saveIdea(personId: string, id: string, fields: Partial<Pick<GiftIdea, "name" | "link" | "notiz" | "besorgt" | "verschenkt">>): Promise<GiftIdea> {
    return this.request<GiftIdea>("PUT", await this.userPath(`/geschenke/personen/${safeId(personId)}/ideen/${safeId(id)}`), fields);
  }

  async saveTermin(id: string | null, fields: Pick<GiftTermin, "name" | "regel" | "personen">): Promise<GiftTermin> {
    if (!id) return this.request<GiftTermin>("POST", await this.userPath("/geschenke/termine"), fields);
    return this.request<GiftTermin>("PUT", await this.userPath(`/geschenke/termine/${safeId(id)}`), fields);
  }

  async deleteTermin(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/geschenke/termine/${safeId(id)}`));
  }

  async deleteIdea(personId: string, id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/geschenke/personen/${safeId(personId)}/ideen/${safeId(id)}`));
  }

  // ---------- Kino & TV ----------

  async media(): Promise<Media[]> {
    return this.request<Media[]>("GET", await this.userPath("/media"));
  }

  async searchMedia(q: string): Promise<MediaSearchResult[]> {
    return this.request<MediaSearchResult[]>("GET", `/media/search?q=${encodeURIComponent(q)}`);
  }

  async seasons(tmdbId: number): Promise<Season[]> {
    return this.request<Season[]>("GET", `/media/tv/${safeId(String(tmdbId))}/seasons`);
  }

  async addMedia(type: "movie" | "tv", tmdbId: number, season?: number, shared = false): Promise<Media> {
    return this.request<Media>("POST", await this.userPath("/media"), { type, tmdbId, season, shared });
  }

  /** Eigene Herzen und Schaujahr setzen oder in die andere Liste verschieben. */
  async updateMedia(id: string, patch: { rating?: number | null; year?: number; shared?: boolean }): Promise<Media> {
    return this.request<Media>("PUT", await this.userPath(`/media/${safeId(id)}`), patch);
  }

  async toggleWatched(id: string): Promise<void> {
    await this.request("PATCH", await this.userPath(`/media/${safeId(id)}/watched`));
  }

  async deleteMedia(id: string): Promise<void> {
    await this.request("DELETE", await this.userPath(`/media/${safeId(id)}`));
  }

  /** Beim Schließen der App: sofort und mit keepalive, damit der Request das Schließen überlebt. */
  sendOnClose(action: TaskAction, id: string, op: string): boolean {
    const token = storedIdToken();
    if (!token || !this.userId || !SAFE_ID.test(id)) return false;
    void fetch(`${TODO_BASE}/user/${safeId(this.userId)}/task/${safeId(id)}/${ACTION_PATH[action]}`, {
      method: "PATCH",
      keepalive: true,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(actionBody(action, op)),
    }).catch(() => undefined);
    return true;
  }
}
