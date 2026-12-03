import { accessToken, logout, type AppConfig } from "../auth";
import type { RecipeInput } from "./logic";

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
  /** Menge ändern und löschen geht nur bei einer einzelnen Zeile, die nicht aus einem Rezept kommt. */
  editable: boolean;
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
  /** „Hab ich meist da“: nicht auf die Einkaufsliste, aber in der Kochansicht. */
  pantry?: boolean;
}

export interface Recipe {
  id: string;
  name: string;
  ingredients: Ingredient[];
}

export interface Meal {
  id: string;
  recipe: string;
  name: string;
  created: string;
}

export interface State {
  units: string[];
  list: Group[];
  staples: Staple[];
  recipes: Recipe[];
  meals: Meal[];
  suggestions: { name: string; unit: string }[];
}

export interface ItemInput {
  name: string;
  qty: number | null;
  unit: string;
}

export class EinkaufApi {
  constructor(private readonly config: AppConfig) {}

  private async request<T = State>(method: string, path: string, body?: unknown): Promise<T> {
    const send = (token: string) =>
      fetch(`/api/einkauf${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const token = await accessToken(this.config);
    if (!token) {
      logout();
      throw new Error("Anmeldung erforderlich");
    }
    let res = await send(token);
    if (res.status === 401) {
      // Einmal erneuern und wiederholen, erst dann zurück zum Login
      const fresh = await accessToken(this.config, { force: true });
      if (fresh) res = await send(fresh);
      if (!fresh || res.status === 401) {
        logout();
        throw new Error("Anmeldung abgelaufen");
      }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${data.error ?? data.message ?? "Fehler"} (${res.status})`);
    return data as T;
  }

  state = () => this.request("GET", "/state");

  addLine = (item: ItemInput) => this.request("POST", "/lines", item);
  addLines = (items: ItemInput[]) => this.request("POST", "/lines", { items });
  checkLines = (ids: string[], done: boolean) => this.request("PATCH", "/lines", { ids, done });
  editLine = (id: string, qty: number | null, unit: string) => this.request("PATCH", `/lines/${id}`, { qty, unit });
  deleteLine = (id: string) => this.request("DELETE", `/lines/${id}`);
  finish = () => this.request("POST", "/finish");

  addStaple = (list: ListKind, item: ItemInput) => this.request("POST", "/staples", { list, ...item });
  addStaples = (list: ListKind, items: ItemInput[]) => this.request("POST", "/staples", { list, items });
  editStaple = (id: string, list: ListKind, item: ItemInput) => this.request("PUT", `/staples/${id}`, { list, ...item });
  deleteStaple = (id: string) => this.request("DELETE", `/staples/${id}`);
  toggleStaple = (id: string) => this.request("POST", `/staples/${id}/toggle`);

  addRecipe = (recipe: RecipeInput) => this.request<State & { created: string }>("POST", "/recipes", recipe);
  editRecipe = (id: string, recipe: RecipeInput) => this.request("PUT", `/recipes/${id}`, recipe);
  deleteRecipe = (id: string) => this.request("DELETE", `/recipes/${id}`);
  activateMeal = (recipe: string) => this.request("POST", "/meals", { recipe });
  deactivateMeal = (id: string) => this.request("DELETE", `/meals/${id}`);
}
