/** Fachlogik für Einkauf ohne React: Ansicht im Hash, Mengen, Schnelleingabe, Vorschläge. */

export const UNITS = ["Stück", "g", "kg", "ml", "l", "EL", "TL", "Packung", "Dose", "Bund", "Prise"] as const;

export type EinkaufView = "liste" | "dinner" | "swipe" | "portionen" | "haushalt" | "lebensmittel" | "laeden" | "kochen" | "rezept" | "einstellungen";

const VIEW_KEYS: EinkaufView[] = ["dinner", "swipe", "portionen", "haushalt", "lebensmittel", "laeden", "kochen", "rezept", "einstellungen"];

export interface Route {
  view: EinkaufView;
  /** Rezept-ID für Kochansicht und Rezept bearbeiten, „neu“ für ein neues Rezept, „import“ für den Rezept-Import. Bei Einkaufsliste und Läden die Laden-ID, bei Läden auch „zuordnen“. */
  id?: string;
  /** „Ich bin hier“ im Reiter eines Ladens oder Artikel hinzufügen unter Läden. */
  sub?: "hier" | "artikel";
}

/** `#/einkauf`, `#/einkauf/haushalt`, `#/einkauf/kochen/<id>` usw. Alles andere zeigt die Einkaufsliste. */
export function einkaufRoute(hash: string): Route {
  const [, key, id, sub] = hash.replace(/^#\/?/, "").split("/");
  const view = VIEW_KEYS.find((v) => v === key) ?? "liste";
  const known = id && /^[\w-]+$/.test(id);
  // Nur echte IDs (uuid hex) aus der Adresszeile übernehmen, sonst landet z. B. "../" im API-Pfad
  if (view === "kochen" || view === "rezept") return known ? { view, id } : { view: "dinner" };
  if (known && (view === "laeden" || key === "liste")) return sub === (view === "laeden" ? "artikel" : "hier") ? { view, id, sub } : { view, id };
  return { view };
}

export function routeHash(route: Route): string {
  if (route.view === "liste" && !route.id) return "#/einkauf";
  return ["#/einkauf", route.view, ...(route.id ? [encodeURIComponent(route.id)] : []), ...(route.sub ? [route.sub] : [])].join("/");
}

/** Menge auf andere Portionen umrechnen. Dieselbe Rundung wie scale_qty im Einkauf-Backend, damit Einkaufsliste und Kochansicht gleich sind. */
export function scaleQty(qty: number | null | undefined, unit: string | undefined, portions: number | null, base: number | undefined): number | null {
  if (qty === null || qty === undefined) return null;
  if (!portions || !base || portions === base) return qty;
  const exact = (qty * portions) / base;
  // Kehrwert der Schrittweite: g und ml ganz (unter 10 eine Nachkommastelle), kg und l auf Tausendstel, sonst Viertel
  const per = unit === "kg" || unit === "l" ? 1000 : unit === "g" || unit === "ml" ? (exact >= 10 ? 1 : 10) : 4;
  return Math.max(Math.round(exact * per + 1e-9), 1) / per;
}

export const DEFAULT_PORTIONS = 4;

type Portioned = { ingredients: { name: string; qty?: number | null; unit?: string }[]; portions?: number };

/** Nur mit Mengen gibt es etwas umzurechnen. */
export const hasAmounts = (r: Portioned): boolean => r.ingredients.some((i) => i.qty);

export const missingPortions = <T extends Portioned>(recipes: T[]): T[] => recipes.filter((r) => !r.portions && hasAmounts(r));

/** Rezept zum Speichern mit neuer Portionszahl, alles andere bleibt. */
export function withPortions(r: Omit<RecipeInput, "ingredients"> & Portioned, portions: number): RecipeInput {
  const { name, url, steps, group, noSwipe } = r;
  return { name, url, steps, group, noSwipe, portions, ingredients: r.ingredients.map((i) => ({ name: i.name, qty: i.qty ?? null, unit: i.unit ?? "" })) };
}

/** Portionen aller Essen eines Rezepts zusammen. null, solange das Rezept keine Portionszahl hat. */
export function totalPortions(meals: { portions?: number }[], base: number | undefined): number | null {
  let sum = 0;
  for (const m of meals) {
    const n = m.portions ?? base;
    if (!n) return null;
    sum += n;
  }
  return sum || null;
}

const PLURALS: Record<string, string> = { Packung: "Packungen", Dose: "Dosen", Prise: "Prisen" };

/** Menge wie „450 g“, „0,5 l“, „2 Dosen“ oder nur „3“. Ohne Menge leer. */
export function formatQty(qty: number | null | undefined, unit = ""): string {
  if (qty === null || qty === undefined) return "";
  const num = qty.toLocaleString("de-DE", { maximumFractionDigits: 3 });
  if (!unit) return num;
  return `${num} ${qty === 1 ? unit : (PLURALS[unit] ?? unit)}`;
}

/** Kurzform für die Einkaufsliste: „6×“ statt „6 Stück“, ein einzelnes Stück bleibt leer. */
export function shortQty(qty: number | null | undefined, unit = ""): string {
  if (unit && unit !== "Stück") return formatQty(qty, unit);
  const num = formatQty(qty);
  return num && num !== "1" ? `${num}×` : "";
}

/** Zahl aus einer Eingabe mit Komma oder Punkt, leer heißt keine Menge, ungültig heißt NaN. */
export function parseQty(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return Number.NaN;
  const n = Number(t);
  return n > 0 ? n : Number.NaN;
}

const UNIT_ALIASES: Record<string, string> = {
  stück: "Stück",
  stk: "Stück",
  st: "Stück",
  x: "Stück",
  g: "g",
  gr: "g",
  kg: "kg",
  ml: "ml",
  l: "l",
  el: "EL",
  tl: "TL",
  packung: "Packung",
  packungen: "Packung",
  pck: "Packung",
  pkg: "Packung",
  dose: "Dose",
  dosen: "Dose",
  bund: "Bund",
  prise: "Prise",
};

const unitOf = (token: string) => UNIT_ALIASES[token.toLowerCase()];

export interface QuickItem {
  name: string;
  qty: number | null;
  unit: string;
}

/**
 * Schnelleingabe: „3 Eier“, „200 g Quark“, „200g Quark“, „Quark 200g“, „Milch 2 l“ oder nur „Brot“.
 * Eine Zahl ohne Einheit vorn oder hinten gilt als Stückzahl.
 */
export function parseQuick(text: string): QuickItem {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const num = (t: string) => /^\d+([.,]\d+)?$/.test(t);
  const glued = (t: string) => t.match(/^(\d+(?:[.,]\d+)?)([a-zA-ZäöüÄÖÜ]+)$/);
  const take = (qtyText: string, unitText: string | undefined, rest: string[]): QuickItem | null => {
    const unit = unitText === undefined ? "" : unitOf(unitText);
    if (unit === undefined || rest.length === 0) return null;
    return { name: rest.join(" "), qty: parseQty(qtyText), unit };
  };

  if (tokens.length >= 2) {
    const [first, second] = tokens;
    const last = tokens.at(-1) as string;
    const beforeLast = tokens.at(-2) as string;
    const g = glued(first);
    const gl = glued(last);
    const found =
      (g && take(g[1], g[2], tokens.slice(1))) ||
      (num(first) && unitOf(second) && take(first, second, tokens.slice(2))) ||
      (num(first) && take(first, undefined, tokens.slice(1))) ||
      (gl && take(gl[1], gl[2], tokens.slice(0, -1))) ||
      (num(beforeLast) && unitOf(last) && take(beforeLast, last, tokens.slice(0, -2))) ||
      (num(last) && take(last, undefined, tokens.slice(0, -1)));
    if (found) return { ...found, unit: found.unit || (found.qty === null ? "" : "Stück") };
  }
  return { name: tokens.join(" "), qty: null, unit: "" };
}

/** Vergleichsform: klein, ohne Akzente und doppelte Leerzeichen. */
export function norm(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Grobe Grundform, damit „Tomate“ und „Tomaten“ sich finden. */
function stem(word: string): string {
  return word.replace(/(en|n|e|s)$/, "");
}

export interface Suggestion {
  name: string;
  unit: string;
  category?: string;
  /** IDs der Läden, fehlt ohne Laden. */
  stores?: string[];
}

/**
 * Bereits eingetragene Artikel passend zur Eingabe. Erst Treffer am Wortanfang, dann im Wort.
 * Ist die Eingabe schon genau ein bekannter Artikel, gibt es keine Vorschläge mehr.
 */
export function matchSuggestions(input: string, all: Suggestion[], limit = 6): Suggestion[] {
  const q = norm(input);
  if (q.length < 2) return [];
  if (all.some((s) => norm(s.name) === q)) return [];
  const qs = stem(q);
  const scored: [number, Suggestion][] = [];
  for (const s of all) {
    const n = norm(s.name);
    let score = -1;
    if (n.startsWith(q) || n.startsWith(qs)) score = 0;
    else if (n.split(" ").some((w) => w.startsWith(qs))) score = 1;
    else if (n.includes(qs)) score = 2;
    if (score >= 0) scored.push([score, s]);
  }
  return scored
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name, "de"))
    .slice(0, limit)
    .map(([, s]) => s);
}

/** Deutsche Sortierung ohne Groß/klein. */
export const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, "de", { sensitivity: "base" });

/** Zutat im Formular: Menge als Text, damit „0,5“ beim Tippen stehen bleibt. */
export interface IngredientForm {
  key: string;
  name: string;
  qty: string;
  unit: string;
}

let formKey = 0;
export const emptyIngredient = (): IngredientForm => ({ key: `i${++formKey}`, name: "", qty: "", unit: "" });

export function ingredientForms(ingredients: { name: string; qty?: number | null; unit?: string }[]): IngredientForm[] {
  return ingredients.map((i) => ({
    key: `i${++formKey}`,
    name: i.name,
    qty: i.qty === null || i.qty === undefined ? "" : String(i.qty).replace(".", ","),
    unit: i.unit ?? "",
  }));
}

export interface RecipeInput {
  name: string;
  ingredients: { name: string; qty: number | null; unit: string }[];
  url?: string;
  steps?: string[];
  group?: string;
  noSwipe?: boolean;
  portions?: number;
}

/** Zubereitung im Formular: ein Schritt pro Zeile. */
export const stepsText = (steps: string[] | undefined): string => (steps ?? []).join("\n");

export function stepsFromText(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Link zum Originalrezept prüfen. Ohne http(s):// wird https:// ergänzt („chefkoch.de/…“). Leer ist erlaubt, ungültig gibt null. */
export function cleanUrl(value: string): string | null {
  let url = value.trim();
  if (!url) return "";
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname.includes(".") || /\s/.test(url)) return null;
  } catch {
    return null;
  }
  return url.length > 2000 ? null : url;
}

/** Anzeige für den Link in der Kochansicht: „Originalrezept“ und die Seite, z. B. „chefkoch.de“. */
export function urlHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Formular in Rezept umwandeln. Leere Zeilen fallen weg, eine Menge ohne Einheit zählt als Stück. Fehler als Text. */
export function recipeFromForm(name: string, rows: IngredientForm[], link = "", steps = "", group = "", noSwipe = false, portions = ""): RecipeInput | string {
  if (!name.trim()) return "Name fehlt";
  const url = cleanUrl(link);
  if (url === null) return "Link ungültig";
  const size = Number(portions.trim());
  if (!Number.isInteger(size) || size < 0 || size > 99) return "Portionen ungültig";
  const ingredients: RecipeInput["ingredients"] = [];
  for (const row of rows) {
    if (!row.name.trim()) continue;
    const qty = parseQty(row.qty);
    if (Number.isNaN(qty)) return `Menge bei ${row.name.trim()} ungültig`;
    const unit = row.unit || (qty === null ? "" : "Stück");
    ingredients.push({ name: row.name.trim(), qty, unit });
  }
  const list = stepsFromText(steps);
  if (list.length > 40) return "Höchstens 40 Schritte";
  if (list.some((s) => s.length > 1000)) return "Ein Schritt ist zu lang (höchstens 1000 Zeichen)";
  return { name: name.trim(), ingredients, url, steps: list, ...(group ? { group } : {}), ...(noSwipe ? { noSwipe } : {}), ...(size ? { portions: size } : {}) };
}

/** Wie oft ein Rezept gerade eingeplant ist, je Rezept-ID. */
export function plannedCount(meals: { recipe: string }[]): Record<string, number> {
  const count: Record<string, number> = {};
  for (const m of meals) count[m.recipe] = (count[m.recipe] ?? 0) + 1;
  return count;
}

/** Essen-Swipe: zufälliges Rezept, das weder eingeplant, ausgeschlossen noch in dieser Runde übersprungen ist. Keins mehr übrig heißt null. */
export function nextSwipe<T extends { id: string; noSwipe?: boolean }>(recipes: T[], planned: Record<string, number>, skipped: string[], rand = Math.random): T | null {
  const left = recipes.filter((r) => !r.noSwipe && !planned[r.id] && !skipped.includes(r.id));
  return left.length ? left[Math.floor(rand() * left.length)] : null;
}

/** „zuletzt gekocht“ für die Swipe-Karte aus dem Datum (JJJJ-MM-TT). */
export function cookedAgo(date: string | undefined, now = new Date()): string {
  if (!date) return "noch nie gekocht";
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.parse(date)) / 864e5);
  const n = (v: number, one: string, many: string) => `vor ${v} ${v === 1 ? one : many}`;
  if (days <= 0) return "heute gekocht";
  if (days === 1) return "gestern gekocht";
  if (days < 14) return `${n(days, "Tag", "Tagen")} gekocht`;
  if (days < 60) return `${n(Math.floor(days / 7), "Woche", "Wochen")} gekocht`;
  return `${n(Math.floor(days / 30), "Monat", "Monaten")} gekocht`;
}

/** Rezepte nach Kategorie in deren Reihenfolge, leere fallen weg. Ohne oder mit unbekannter Kategorie unter „Sonstiges“ (zuletzt). */
export function groupRecipes<T extends { group?: string }>(recipes: T[], groups: { id: string; name: string }[]): { id: string; name: string; recipes: T[] }[] {
  const known = new Set(groups.map((g) => g.id));
  const other = groups.find((g) => g.id === "sonstiges") ?? { id: "sonstiges", name: "Sonstiges" };
  const list = [...groups.filter((g) => g.id !== other.id), other];
  return list
    .map((g) => ({ ...g, recipes: recipes.filter((r) => (r.group && known.has(r.group) ? r.group : other.id) === g.id) }))
    .filter((g) => g.recipes.length > 0);
}

export const OTHER_CATEGORY = "sonstiges";

/** Kategorie eines Namens aus dem Katalog, sonst „Sonstiges“ (offline hinzugefügt, der Server rät beim nächsten Stand). */
export function categoryFor(name: string, suggestions: Suggestion[]): string {
  const key = norm(name);
  return suggestions.find((s) => norm(s.name) === key)?.category ?? OTHER_CATEGORY;
}

type InStores = { stores?: string[] };
type Shop = { id: string; name: string };

/** Läden eines Artikels, leer heißt noch keiner. Ein Stand vom Gerät kann noch die leere ID des früheren Supermarkts haben. */
export const storesOf = (item: InStores): string[] => (item.stores ?? []).filter(Boolean);

/** Läden eines Artikelnamens. */
export function storesFor(name: string, known: ({ name: string } & InStores)[]): string[] {
  const key = norm(name);
  return storesOf(known.find((s) => norm(s.name) === key) ?? {});
}

/** Laden an- oder abwählen. */
export const toggleStore = (ids: string[], id: string): string[] => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]);

/** Nur die Artikel, deren gewählte Läden von den gemerkten abweichen. */
export function storeChanges(rows: ({ name: string } & InStores)[], suggestions: Suggestion[]): { name: string; stores: string[] }[] {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
  return rows.flatMap(({ name, stores }) => (name.trim() && stores && !same(stores, storesFor(name, suggestions)) ? [{ name: name.trim(), stores }] : []));
}

/** Namen der Läden eines Artikels in fester Reihenfolge. */
export const storeNames = (ids: string[], stores: Shop[]): string[] => stores.flatMap((s) => (ids.includes(s.id) ? [s.name] : []));

export type Source = "haushalt" | "lebensmittel" | "rezept";

export interface Article extends Suggestion {
  sources: Source[];
  /** Woher der Artikel kommt, z. B. „Lebensmittel, Pfannkuchen“. */
  origin: string;
}

/** Alle bekannten Artikel mit ihrer Herkunft aus Haushalt, Lebensmittel und Rezepten. Ab drei Rezepten steht nur deren Anzahl da. */
export function articles(state: { suggestions: Suggestion[]; staples: { list: "haushalt" | "lebensmittel"; name: string }[]; recipes: { name: string; ingredients: { name: string }[] }[] }): Article[] {
  return state.suggestions.map((s) => {
    const key = norm(s.name);
    const lists = [...new Set(state.staples.filter((x) => norm(x.name) === key).map((x) => x.list))];
    const recipes = state.recipes.filter((r) => r.ingredients.some((i) => norm(i.name) === key)).map((r) => r.name);
    const origin = [...lists.map((l) => (l === "haushalt" ? "Haushalt" : "Lebensmittel")), ...(recipes.length > 2 ? [`${recipes.length} Rezepte`] : recipes)];
    return { ...s, sources: [...lists, ...(recipes.length ? ["rezept" as const] : [])], origin: origin.join(", ") };
  });
}

export interface CategorySection<T> {
  key: string;
  label: string;
  items: T[];
}

/**
 * Offene Zeilen nach Ladenkategorie in der Reihenfolge der Kategorien, darin alphabetisch. Leere Kategorien fallen weg.
 * Unbekannte Kategorien (oder ein alter Stand ohne Kategorien) landen unter „Sonstiges“.
 */
export function sectionsByCategory<T extends { name: string; category?: string }>(
  items: T[],
  categories: { key: string; label: string }[],
): CategorySection<T>[] {
  const known = new Set(categories.map((c) => c.key));
  const all = known.has(OTHER_CATEGORY) ? categories : [...categories, { key: OTHER_CATEGORY, label: "Sonstiges" }];
  return all
    .map((c) => ({
      ...c,
      items: items.filter((i) => (i.category && known.has(i.category) ? i.category : OTHER_CATEGORY) === c.key).sort(byName),
    }))
    .filter((c) => c.items.length > 0);
}

/** Schrittweite für Minus/Plus: 50 g bzw. 50 ml, 0,1 kg bzw. 0,1 l, sonst 1 (Stück, Packung, EL …). */
export function qtyStep(unit: string): number {
  if (unit === "g" || unit === "ml") return 50;
  if (unit === "kg" || unit === "l") return 0.1;
  return 1;
}

/**
 * Eine Stufe weniger oder mehr. Krumme Mengen rasten erst auf die nächste Stufe ein (330 g → 300 g → 250 g).
 * Unter der kleinsten Stufe wird es 0, das heißt entfernen. Ohne Menge startet Plus bei einer Stufe.
 */
export function stepQty(qty: number | null, unit: string, dir: 1 | -1): number {
  const step = qtyStep(unit);
  const current = qty ?? 0;
  const units = current / step;
  const snapped = dir > 0 ? Math.floor(units + 1e-9) + 1 : Math.ceil(units - 1e-9) - 1;
  return Math.max(0, Math.round(snapped * step * 1000) / 1000);
}

/** Größere Einheit für den Gruppenschlüssel, wie auf dem Server (g und kg zusammen). */
export function largeUnit(unit: string): string {
  if (unit === "g") return "kg";
  if (unit === "ml") return "l";
  return unit;
}
