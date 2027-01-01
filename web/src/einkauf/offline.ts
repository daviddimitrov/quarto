/**
 * Einkauf ohne Netz: der letzte Stand liegt auf dem Gerät, Abhaken und Hinzufügen werden gemerkt und nachgeschickt.
 *
 * Angezeigt wird immer der letzte Stand vom Server mit den noch nicht gesendeten Änderungen obendrauf.
 * Jede Änderung ist so gebaut, dass doppeltes Senden nichts kaputt macht (feste IDs, Zielzustand statt Umschalten).
 */

import { ApiError, OfflineError, type EinkaufApi, type Group, type ItemInput, type ListKind, type State } from "./api";
import { categoryFor, largeUnit, norm, storesFor } from "./logic";

export type Op =
  | { type: "check"; ids: string[]; done: boolean }
  | { type: "add"; id: string; item: ItemInput }
  /** `line` ist die ID der neuen Zeile beim Draufsetzen, damit man sie auch offline gleich abhaken kann. */
  | { type: "staple"; id: string; open: boolean; line: string }
  | { type: "finish"; ids: string[] }
  /** Menge einer Gruppe setzen, `qty` null entfernt sie. */
  | { type: "adjust"; ids: string[]; qty: number | null; unit: string }
  /** Läden eines Artikels, gilt überall. */
  | { type: "stores"; name: string; stores: string[] }
  /** Essen gekocht: `meals` sind die Einplanungen, die damit weg sind. */
  | { type: "cooked"; recipe: string; meals: string[] };

const LABELS: Record<ListKind, string> = { haushalt: "Haushalt", lebensmittel: "Lebensmittel" };

export const STATE_KEY = "quarto.einkauf.state";
export const QUEUE_KEY = "quarto.einkauf.queue";
/** Ohne Netz alle 20 Sekunden einen neuen Versuch. */
export const RETRY_MS = 20_000;

export const OFFLINE_HINT = "Offline";

export function newId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

function groupKey(g: Pick<Group, "key">, done: boolean): string {
  return `${g.key.slice(0, g.key.lastIndexOf("|"))}|${done ? 1 : 0}`;
}

/** Gleicher Artikel, gleiche Einheit, gleicher Status: wie auf dem Server zu einer Zeile zusammenfassen. */
function merge(list: Group[]): Group[] {
  const byKey = new Map<string, Group>();
  for (const g of list) {
    const other = byKey.get(g.key);
    if (!other) {
      byKey.set(g.key, g);
      continue;
    }
    byKey.set(g.key, {
      ...other,
      qty: other.qty === null && g.qty === null ? null : (other.qty ?? 0) + (g.qty ?? 0),
      ids: [...other.ids, ...g.ids],
      origins: [...new Set([...other.origins, ...g.origins])],
      editable: false,
      parts: undefined,
    });
  }
  return [...byKey.values()];
}

function addGroup(state: State, id: string, item: ItemInput, origins: string[]): Group[] {
  const key = `${norm(item.name)}|${item.unit}|0`;
  const known = [...state.list, ...state.suggestions];
  const category = categoryFor(item.name, known);
  const stores = storesFor(item.name, known);
  const group = { key, name: item.name, unit: item.unit, qty: item.qty, done: false, ids: [id], origins, editable: origins.length === 0, category, stores };
  return merge([...state.list, group]);
}

/** Eine gemerkte Änderung so auf den Stand anwenden, wie der Server es tun wird. Der nächste Stand vom Server korrigiert Details. */
export function applyOp(state: State, op: Op): State {
  switch (op.type) {
    case "check": {
      const ids = new Set(op.ids);
      const list = state.list.map((g) => (g.ids.some((i) => ids.has(i)) ? { ...g, done: op.done, key: groupKey(g, op.done) } : g));
      return { ...state, list: merge(list) };
    }
    case "add":
      return { ...state, list: addGroup(state, op.id, op.item, []) };
    case "finish": {
      const ids = new Set(op.ids);
      return { ...state, list: state.list.filter((g) => !(g.done && g.ids.every((i) => ids.has(i)))) };
    }
    case "adjust": {
      const ids = new Set(op.ids);
      const hit = (g: Group) => g.ids.some((i) => ids.has(i));
      if (op.qty === null) return { ...state, list: state.list.filter((g) => !hit(g)) };
      const qty = op.qty;
      const list = state.list.map((g) =>
        hit(g) ? { ...g, qty, unit: op.unit, parts: undefined, key: `${norm(g.name)}|${largeUnit(op.unit)}|${g.done ? 1 : 0}` } : g,
      );
      return { ...state, list: merge(list) };
    }
    case "stores": {
      const set = <T extends { name: string }>(items: T[]) => items.map((i) => (norm(i.name) === norm(op.name) ? { ...i, stores: op.stores } : i));
      const known = state.suggestions.some((s) => norm(s.name) === norm(op.name));
      const suggestions = known ? state.suggestions : [...state.suggestions, { name: op.name, unit: "", stores: op.stores }];
      return { ...state, list: set(state.list), suggestions: set(suggestions) };
    }
    case "cooked":
      // Noch offene Zutaten nimmt der Server von der Liste
      return { ...state, meals: state.meals.filter((m) => !op.meals.includes(m.id)) };
    case "staple": {
      const staple = state.staples.find((s) => s.id === op.id);
      if (!staple || staple.open === op.open) return state;
      const staples = state.staples.map((s) => (s.id === op.id ? { ...s, open: op.open } : s));
      const label = LABELS[staple.list];
      if (op.open) {
        const item = { name: staple.name, qty: staple.qty ?? null, unit: staple.unit ?? "" };
        return { ...state, staples, list: addGroup(state, op.line, item, [label]) };
      }
      // Herunternehmen: die offene Zeile, die nur aus dieser Liste kommt. Steckt sie in einer Sammelzeile, richtet es der Server.
      const list = state.list.filter(
        (g) => !(!g.done && g.ids.length === 1 && norm(g.name) === norm(staple.name) && g.origins.length === 1 && g.origins[0] === label),
      );
      return { ...state, staples, list };
    }
  }
}

async function send(api: EinkaufApi, op: Op): Promise<State> {
  switch (op.type) {
    case "check":
      return api.checkLines(op.ids, op.done);
    case "add":
      return api.addLine(op.item, op.id);
    case "finish":
      return api.finish(op.ids);
    case "adjust":
      return api.adjustLines(op.ids, op.qty, op.unit);
    case "stores":
      return api.saveItemStores([{ name: op.name, stores: op.stores }]);
    case "cooked": {
      let state = await api.recipeCooked(op.recipe);
      for (const id of op.meals) state = await api.deactivateMeal(id);
      return state;
    }
    case "staple":
      return api.toggleStaple(op.id, op.open, op.line);
  }
}

export interface View {
  state: State | null;
  error: string | null;
  /** Letzter Versuch ging nicht durch. */
  offline: boolean;
  /** Gemerkte Änderungen, die noch nicht beim Server sind. */
  pending: number;
  /** Zeitpunkt des angezeigten Server-Stands (ISO). */
  savedAt: string | null;
}

interface Saved {
  state: State;
  savedAt: string;
}

function read<T>(storage: Storage | null, key: string): T | null {
  try {
    const raw = storage?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(storage: Storage | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    /* Speicher voll oder gesperrt: dann eben nur bis zum Schließen der App */
  }
}

export function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class EinkaufStore {
  private server: Saved | null;
  private queue: Op[];
  private error: string | null = null;
  private offline = false;
  private seq = 0;
  private applied = 0;
  private flushing: Promise<void> | null = null;
  private view: View;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly api: EinkaufApi,
    private readonly storage: Storage | null = defaultStorage(),
  ) {
    this.server = read<Saved>(storage, STATE_KEY);
    this.queue = read<Op[]>(storage, QUEUE_KEY) ?? [];
    this.view = this.build();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getView = () => this.view;

  private build(): View {
    const state = this.server ? this.queue.reduce((s, op) => applyOp(s, op), this.server.state) : null;
    return { state, error: this.error, offline: this.offline, pending: this.queue.length, savedAt: this.server?.savedAt ?? null };
  }

  private emit(): void {
    this.view = this.build();
    for (const fn of this.listeners) fn();
  }

  dismiss = () => {
    this.error = null;
    this.emit();
  };

  /** Antwort übernehmen, aber nie eine ältere über eine neuere. */
  private accept(mine: number, state: State): void {
    this.offline = false;
    if (mine < this.applied) return;
    this.applied = mine;
    this.server = { state, savedAt: new Date().toISOString() };
    write(this.storage, STATE_KEY, this.server);
  }

  /** Änderung, die nur mit Netz geht (Rezepte, Artikel anlegen, Mengen ändern). */
  run = (call: () => Promise<State>): Promise<void> => this.call(call, OFFLINE_HINT);

  private async call(call: () => Promise<State>, offlineError: string | null): Promise<void> {
    const mine = ++this.seq;
    try {
      this.accept(mine, await call());
      this.error = null;
    } catch (err) {
      if (err instanceof OfflineError) {
        this.offline = true;
        this.error = offlineError ?? this.error;
      } else {
        this.error = err instanceof Error ? err.message : String(err);
      }
    }
    this.emit();
  }

  /** Neu laden. Stehen noch Änderungen aus, gehen erst die raus, die Antwort bringt den neuen Stand mit. */
  refresh = (): Promise<void> => (this.queue.length ? this.flush() : this.call(this.api.state, null));

  /** Änderung merken, sofort anzeigen und senden, sobald es geht. */
  push = (op: Op): Promise<void> => {
    this.queue = [...this.queue, op];
    write(this.storage, QUEUE_KEY, this.queue);
    this.emit();
    return this.flush();
  };

  flush = (): Promise<void> => {
    this.flushing ??= this.drain().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  };

  private async drain(): Promise<void> {
    while (this.queue.length) {
      const op = this.queue[0];
      const mine = ++this.seq;
      try {
        this.accept(mine, await send(this.api, op));
        this.error = null;
      } catch (err) {
        // Server lehnt die Änderung ab (z. B. Artikel inzwischen gelöscht): verwerfen, sonst hängt alles dahinter fest.
        // Alles andere (kein Netz, Anmeldung, Serverfehler) bleibt gemerkt und geht beim nächsten Versuch raus.
        const rejected = err instanceof ApiError && err.status >= 400 && err.status < 500;
        if (!rejected) {
          this.offline = err instanceof OfflineError;
          if (!this.offline) this.error = err instanceof Error ? err.message : String(err);
          this.emit();
          return;
        }
        this.error = err.message;
      }
      this.queue = this.queue.slice(1);
      write(this.storage, QUEUE_KEY, this.queue);
      this.emit();
    }
  }

  /** Beim Zurückkehren in die App, wenn das Netz wiederkommt und regelmäßig, solange etwas aussteht. */
  start(): () => void {
    void this.refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void this.refresh();
    };
    const onOnline = () => void this.refresh();
    const timer = setInterval(() => {
      if (this.offline || this.queue.length) void this.refresh();
    }, RETRY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }
}
