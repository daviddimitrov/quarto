import { accessToken, logout, type AppConfig } from "../auth";
import type { RecipeInput, Suggestion } from "./logic";

export type ListKind = "haushalt" | "lebensmittel";

/** Eine Zeile der Einkaufsliste: gleicher Artikel mit gleicher Einheit, Mengen addiert. */
export interface Group {
  key: string;
  name: string;
  unit: string;
  qty: number | null;
  done: boolean;
  ids: string[];
  /** Rezepte, „Haushalt“ oder „Lebensmittel“. Frei eingetragene Artikel haben keine Herkunft. */
  origins: string[];
  /** Menge je Herkunft. Fehlt bei offline geänderten Zeilen, der nächste Stand vom Server bringt sie mit. */
  parts?: { kind: "meal" | "staple" | "manual" | "extra"; label: string; qty: number | null; times: number }[];
  /** Einzelne, frei eingetragene Zeile. Die Menge lässt sich bei jeder Gruppe ändern (adjustLines), siehe Einkauf.tsx. */
  editable: boolean;
  /** Ladenkategorie, z. B. „obst-gemuese“. Fehlt bei einem Stand aus der Zeit vor den Kategorien. */
  category?: string;
  /** IDs der Läden, in denen es den Artikel gibt. Leer oder fehlend heißt noch keiner. */
  stores?: string[];
}

/** Laden, vom Haushalt selbst angelegt. */
export interface Store {
  id: string;
  name: string;
}

export interface Category {
  key: string;
  label: string;
}

export interface Staple {
  id: string;
  list: ListKind;
  name: string;
  qty?: number;
  unit?: string;
  /** Steht gerade offen auf der Einkaufsliste. */
  open: boolean;
}

export interface Ingredient {
  name: string;
  qty?: number | null;
  unit?: string;
}

export interface Recipe {
  id: string;
  name: string;
  ingredients: Ingredient[];
  /** Link zum Originalrezept, optional */
  url?: string;
  /** Zubereitung, optional (vor allem bei Rezepten vom Foto) */
  steps?: string[];
  /** ID der Rezept-Kategorie, fehlt oder unbekannt heißt „Sonstiges“ */
  group?: string;
  /** true = nicht im Essen-Swipe „Was essen wir?“ (z. B. Plätzchen) */
  noSwipe?: boolean;
  /** Für wie viele Portionen die Zutaten gelten. Fehlt, bis man es beim ersten Einplanen oder Kochen angibt. */
  portions?: number;
  /** Datum (JJJJ-MM-TT) des letzten „Gekocht“, fehlt bei nie gekochten */
  cooked?: string;
}

/** Rezept-Kategorie in Family Dinner, feste Liste vom Server. */
export interface DinnerGroup {
  id: string;
  name: string;
}

/** Vom Import gelesenes Rezept, noch nicht gespeichert. Die App zeigt es als Vorschau im Rezept-Editor. */
export interface RecipeDraft {
  name: string;
  url: string;
  ingredients: Ingredient[];
  steps: string[];
  portions?: number | null;
}

export interface ImportResult {
  recipe: RecipeDraft;
  /** false: KI war nicht verfügbar, die Zutaten wurden nur einfach zerlegt. */
  ki: boolean;
  /** Kosten der KI-Anfrage in US-Dollar */
  usd: number | null;
}

/** Ein Foto für den Import, verkleinert und als JPEG in Base64. */
export interface ImportImage {
  media_type: "image/jpeg";
  data: string;
}

export interface Meal {
  id: string;
  recipe: string;
  name: string;
  created: string;
  /** Eingeplante Portionen, fehlt bei Rezepten ohne Portionszahl. */
  portions?: number;
  /** Keine Zutat mehr auf der Einkaufsliste: steht unter „Diese Woche“, sonst „Geplant“. */
  bought?: boolean;
}

export interface State {
  units: string[];
  /** Ladenkategorien in der Reihenfolge wie im Supermarkt. */
  categories?: Category[];
  stores?: Store[];
  list: Group[];
  staples: Staple[];
  recipes: Recipe[];
  meals: Meal[];
  dinnerGroups?: DinnerGroup[];
  suggestions: Suggestion[];
}

export interface ItemInput {
  name: string;
  qty: number | null;
  unit: string;
}

/** Keine Antwort vom Server: kein Netz, Funkloch oder Zeitüberschreitung. Die App merkt sich Änderungen dann. */
export class OfflineError extends Error {
  constructor() {
    super("Keine Verbindung");
  }
}

/** Der Server hat geantwortet, aber abgelehnt. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Länger warten lohnt im Laden nicht: lieber merken und später nachschicken. */
export const TIMEOUT_MS = 15_000;
/** Ein Rezept vom Foto liest die KI in bis zu ~25 Sekunden. */
export const IMPORT_TIMEOUT_MS = 35_000;

export class EinkaufApi {
  constructor(private readonly config: AppConfig) {}

  private async request<T = State>(method: string, path: string, body?: unknown, timeout = TIMEOUT_MS): Promise<T> {
    const send = async (token: string) => {
      try {
        return await fetch(`/api/einkauf${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeout),
        });
      } catch {
        throw new OfflineError();
      }
    };
    const token = await this.token();
    if (!token) {
      logout();
      throw new Error("Anmeldung erforderlich");
    }
    let res = await send(token);
    if (res.status === 401) {
      // Einmal erneuern und wiederholen, erst dann zurück zum Login
      const fresh = await this.token(true);
      if (fresh) res = await send(fresh);
      if (!fresh || res.status === 401) {
        logout();
        throw new Error("Anmeldung abgelaufen");
      }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(`${data.error ?? data.message ?? "Fehler"} (${res.status})`, res.status);
    return data as T;
  }

  /** Token erneuern geht ohne Netz auch nicht. Abgelehnte Anmeldungen kommen dagegen als null. */
  private async token(force = false): Promise<string | null> {
    try {
      return await accessToken(this.config, { force });
    } catch {
      throw new OfflineError();
    }
  }

  state = () => this.request("GET", "/state");

  /** Mit eigener ID, damit ein wiederholter Versuch nichts doppelt anlegt. */
  addLine = (item: ItemInput, id?: string) => this.request("POST", "/lines", id ? { id, ...item } : item);
  checkLines = (ids: string[], done: boolean) => this.request("PATCH", "/lines", { ids, done });
  editLine = (id: string, qty: number | null, unit: string) => this.request("PATCH", `/lines/${encodeURIComponent(id)}`, { qty, unit });
  deleteLine = (id: string) => this.request("DELETE", `/lines/${encodeURIComponent(id)}`);
  /**
   * Gesamtmenge einer (Sammel-)Zeile setzen, z. B. 450 g Quark aus zwei Rezepten auf 200 g. `qty` null entfernt alle Zeilen.
   * Zielzustand statt Differenz, damit ein wiederholter Versuch nichts doppelt abzieht.
   */
  adjustLines = (ids: string[], qty: number | null, unit: string) => this.request("POST", "/lines/adjust", { ids, qty, unit });
  /** Ohne IDs alle abgehakten Zeilen, sonst nur diese. */
  finish = (ids?: string[]) => this.request("POST", "/finish", ids ? { ids } : undefined);

  /** Laden anlegen, mit bekannter ID umbenennen. */
  saveStore = (store: Store) => this.request("POST", "/stores", store);
  deleteStore = (id: string) => this.request("DELETE", `/stores/${encodeURIComponent(id)}`);
  /** Läden je Artikelname, gilt überall. */
  saveItemStores = (items: { name: string; stores: string[] }[]) => this.request("PUT", "/item-stores", { items });

  addStaple = (list: ListKind, item: ItemInput) => this.request("POST", "/staples", { list, ...item });
  editStaple = (id: string, list: ListKind, item: ItemInput) => this.request("PUT", `/staples/${encodeURIComponent(id)}`, { list, ...item });
  deleteStaple = (id: string) => this.request("DELETE", `/staples/${encodeURIComponent(id)}`);
  /** Ohne Ziel umschalten, mit `open` genau diesen Zustand setzen. `line` ist die ID der neuen Zeile. */
  toggleStaple = (id: string, open?: boolean, line?: string) =>
    this.request("POST", `/staples/${encodeURIComponent(id)}/toggle`, open === undefined ? undefined : { open, ...(line ? { line } : {}) });

  /** Mit eigener ID, damit ein doppelter Tipp auf Speichern nichts doppelt anlegt. */
  addRecipe = (recipe: RecipeInput, id?: string) => this.request<State & { created: string }>("POST", "/recipes", id ? { id, ...recipe } : recipe);
  editRecipe = (id: string, recipe: RecipeInput) => this.request("PUT", `/recipes/${encodeURIComponent(id)}`, recipe);
  deleteRecipe = (id: string) => this.request("DELETE", `/recipes/${encodeURIComponent(id)}`);
  /** Rezept aus Link, eingefügtem Text oder Fotos lesen. Bei Text und Fotos kommt ein mitgeschickter Link ins Rezept. Speichert nichts, das Ergebnis ist eine Vorschau. */
  importRecipe = (source: { url: string } | { bilder: ImportImage[]; url?: string } | { text: string; url?: string }) =>
    this.request<ImportResult>("POST", "/recipes/import", source, IMPORT_TIMEOUT_MS);
  /** Ohne Portionen gilt die normale Größe des Rezepts. */
  activateMeal = (recipe: string, portions?: number) => this.request("POST", "/meals", portions ? { recipe, portions } : { recipe });
  recipeCooked = (id: string) => this.request("POST", `/recipes/${encodeURIComponent(id)}/cooked`);
  deactivateMeal = (id: string) => this.request("DELETE", `/meals/${encodeURIComponent(id)}`);
}
