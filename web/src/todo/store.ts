/**
 * Zustand von Heute und Alle mit Optimistic UI wie in der bisherigen App:
 * sofort den Cache zeigen, im Hintergrund neu laden, Aktionen erst nach 5 Sekunden senden.
 */

import { createBody, editBody, parseEvergreens, shiftedDue, type TaskForm, type TodoView } from "./alle";
import type { TaskAction, TodoApi } from "./api";
import { linesToSubtasks, neighborOrdnung, orderGroup, parseQuick, slotOrdnung, sortByOrdnung, toDoneItem, type AufbruchPlan } from "./logic";
import type { DoneItem, Kontext, Profile, Task } from "./types";

export const UNDO_MS = 5000;
/** Mit Ersatz-Vorschlägen bleibt mehr Zeit zum Lesen und Auswählen. */
export const ALTS_MS = 20000;

const UNDO_LABELS: Record<TaskAction, string> = {
  done: "Erledigt",
  "not-today": "Nicht heute",
  "to-today": "Auf heute",
  tomorrow: "Auf morgen",
  "next-week": "Nächste Woche",
};

const REPLACE_ACTIONS: TaskAction[] = ["not-today", "tomorrow", "next-week"];

export interface Pending {
  action: TaskAction;
  ids: string[];
  label: string;
  /** Laufzeit des Balkens. */
  ms: number;
  /** Zählt hoch, damit die Oberfläche den Balken neu startet. */
  seq: number;
}

/** Ersatz-Vorschläge, wenn heute etwas wegfällt. Nach dem ersten Tipp bleibt der Hinweis bis „Fertig“ stehen. */
export interface Alts {
  items: Task[];
  taken: string[];
  minutes: number;
  locked: boolean;
}

export interface TodoState {
  view: TodoView;
  /** Umschalter in Alle: Privat oder Arbeit. */
  allKontext: Kontext;
  /** Alle im gewählten Kontext, mit den Evergreens. */
  all: Task[] | null;
  today: Task[] | null;
  long: Task[] | null;
  evergreens: Task[];
  done: DoneItem[];
  profile: Profile | null;
  aufbruch: AufbruchPlan | null;
  pending: Pending | null;
  alts: Alts | null;
  error: string | null;
}

type Api = Pick<
  TodoApi,
  | "today"
  | "long"
  | "all"
  | "done"
  | "profile"
  | "evergreens"
  | "aufbruch"
  | "replacements"
  | "action"
  | "putTask"
  | "createTask"
  | "deleteTask"
  | "sendOnClose"
>;

type Snapshot = Pick<TodoState, "today" | "long" | "done" | "all">;
type ListKey = "today" | "long";

const CACHED = ["today", "long", "evergreens", "done", "profile", "aufbruch"] as const;

const settle = <T>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

export class TodoStore {
  private state: TodoState;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: Snapshot | null = null;
  private seq = 0;
  private tmp = 0;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly api: Api,
    private readonly cacheKey: string,
    private readonly storage: Storage | null = safeStorage(),
  ) {
    const allKontext: Kontext = this.read<string>("allKontext") === "arbeit" ? "arbeit" : "privat";
    this.state = {
      view: "heute",
      allKontext,
      all: this.read<Task[]>(`all.${allKontext}`),
      today: this.read<Task[]>("today"),
      long: this.read<Task[]>("long"),
      evergreens: this.read<Task[]>("evergreens") ?? [],
      done: this.read<DoneItem[]>("done") ?? [],
      profile: this.read<Profile>("profile"),
      aufbruch: this.read<AufbruchPlan>("aufbruch"),
      pending: null,
      alts: null,
      error: null,
    };
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): TodoState => this.state;

  private set(patch: Partial<TodoState>): void {
    this.state = { ...this.state, ...patch };
    for (const key of CACHED) if (key in patch) this.write(key, this.state[key]);
    if ("all" in patch) this.write(`all.${this.state.allKontext}`, this.state.all);
    if ("allKontext" in patch) this.write("allKontext", this.state.allKontext);
    this.listeners.forEach((fn) => fn());
  }

  /** Cache für die Ansichten außerhalb des Stores (Kino & TV, Aufbruch), unter demselben Schlüssel. */
  cached<T>(name: string): T | null {
    return this.read<T>(name);
  }

  remember(name: string, value: unknown): void {
    this.write(name, value);
  }

  /** Aufbruch-Ansicht hat den Plan geändert: Leiste auf Heute gleich mitziehen. */
  setAufbruch(plan: AufbruchPlan | null): void {
    this.set({ aufbruch: plan });
  }

  private read<T>(name: string): T | null {
    try {
      return JSON.parse(this.storage?.getItem(`${this.cacheKey}.${name}`) ?? "null") as T | null;
    } catch {
      return null;
    }
  }

  private write(name: string, value: unknown): void {
    try {
      this.storage?.setItem(`${this.cacheKey}.${name}`, JSON.stringify(value));
    } catch {
      /* Speicher voll oder gesperrt, die App läuft dann ohne Cache */
    }
  }

  /** Aktuellen Stand vom Server holen. Solange eine Aktion auf Rückgängig wartet, nicht, sonst käme sie kurz zurück. */
  load(): Promise<void> {
    if (this.state.pending) return Promise.resolve();
    const main = this.loadMain();
    return this.state.view === "alle" ? Promise.all([main, this.loadAll()]).then(() => undefined) : main;
  }

  private loadMain(): Promise<void> {
    this.loading ??= Promise.all([
      settle(this.api.today()),
      settle(this.api.long()),
      settle(this.api.done()),
      settle(this.api.profile()),
      settle(this.api.evergreens()),
      settle(this.api.aufbruch()),
    ])
      .then(([today, long, done, profile, evergreens, aufbruch]) => {
        if (this.state.pending) return;
        // Was nicht kam (Funkloch), bleibt aus dem Cache stehen
        const patch: Partial<TodoState> = {};
        if (today) patch.today = today;
        if (long) patch.long = long;
        if (done) patch.done = done;
        if (profile) patch.profile = profile;
        if (evergreens) patch.evergreens = evergreens;
        if (aufbruch) patch.aufbruch = aufbruch.plan;
        if (Object.keys(patch).length) this.set(patch);
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /** Liste in Alle für den gewählten Kontext. */
  private loadAll(): Promise<void> {
    const kontext = this.state.allKontext;
    return settle(this.api.all(kontext)).then((all) => {
      if (all && !this.state.pending && this.state.allKontext === kontext) this.set({ all });
    });
  }

  setView(view: TodoView): void {
    if (view === this.state.view) return;
    void this.commit();
    this.set({ view, alts: null });
    void this.load();
  }

  setAllKontext(kontext: Kontext): void {
    if (kontext === this.state.allKontext) return;
    void this.commit();
    this.set({ allKontext: kontext, all: this.read<Task[]>(`all.${kontext}`) });
    void this.loadAll();
  }

  /** Offene Aufgaben von Heute, in der Reihenfolge der Ordnung. */
  openToday(): Task[] {
    return sortByOrdnung(this.state.today ?? []);
  }

  find(id: string): Task | undefined {
    return [...(this.state.today ?? []), ...(this.state.long ?? []), ...(this.state.all ?? [])].find((t) => String(t.id) === id);
  }

  private listOf(id: string): ListKey | null {
    if (this.state.today?.some((t) => String(t.id) === id)) return "today";
    if (this.state.long?.some((t) => String(t.id) === id)) return "long";
    return null;
  }

  /** Zeigt das Ergebnis sofort, gesendet wird nach 5 Sekunden. Was umzieht, zieht sichtbar um. */
  run(action: TaskAction, ids: string[]): void {
    void this.commit();
    const first = this.find(ids[0]);
    this.snapshot = { today: this.state.today, long: this.state.long, done: this.state.done, all: this.state.all };
    if (this.state.view === "alle") {
      this.runInAll(action, ids, first);
      return;
    }
    const fromToday = this.listOf(ids[0]) === "today";
    const has = (t: { id: string }) => ids.includes(String(t.id));
    let today = this.state.today ?? [];
    let long = this.state.long ?? [];

    if (action === "to-today") {
      // Aus Einmalig nach Heute: ans Ende der eigenen Gruppe, Einmaliges also ganz unten
      const moved = [...today];
      long.filter(has).forEach((t) => moved.push({ ...t, today: 1, ordnung: slotOrdnung(moved, orderGroup(t)) }));
      today = moved;
      long = long.filter((t) => !has(t));
    } else if (action === "done") {
      const finished = [...today, ...long].filter(has).map(toDoneItem);
      today = today.filter((t) => !has(t));
      long = long.filter((t) => !has(t));
      this.state = { ...this.state, done: [...this.state.done, ...finished] };
    } else {
      // Einmalige gehen mit „Nicht heute“ zurück nach Einmalig, alles andere verschwindet aus Heute
      const back = action === "not-today" ? today.filter((t) => has(t) && t.longTerm).map((t) => ({ ...t, today: 0 })) : [];
      today = today.filter((t) => !has(t));
      long = [...long, ...back];
    }

    const pending = this.startPending(action, ids, first);
    this.set({ today, long, done: this.state.done, pending, alts: null });
    if (first && fromToday && ids.length === 1 && REPLACE_ACTIONS.includes(action)) this.offerReplacements(first, pending);
  }

  /**
   * In Alle bleibt die Zeile stehen: Heute/Nicht heute ändert nur das Menü, Morgen und Nächste Woche zeigen
   * sofort die neue Fälligkeit, Erledigt streicht die Zeile durch, bis die Aktion rausgeht.
   */
  private runInAll(action: TaskAction, ids: string[], first: Task | undefined): void {
    const has = (t: Task) => ids.includes(String(t.id));
    let change: ((t: Task) => Task) | null = null;
    if (action === "to-today" || action === "not-today") change = (t) => ({ ...t, today: action === "to-today" ? 1 : 0 });
    else if (action === "tomorrow" || action === "next-week") {
      const due = shiftedDue(action);
      change = (t) => ({ ...t, dueDate: due, today: 0 });
    }
    const all = change && this.state.all ? this.state.all.map((t) => (has(t) ? (change as (t: Task) => Task)(t) : t)) : this.state.all;
    this.set({ all, pending: this.startPending(action, ids, first), alts: null });
  }

  private startPending(action: TaskAction, ids: string[], first: Task | undefined): Pending {
    this.seq += 1;
    this.timer = setTimeout(() => void this.commit(), UNDO_MS);
    return { action, ids, label: `${UNDO_LABELS[action]}: ${first?.name ?? ""}`, ms: UNDO_MS, seq: this.seq };
  }

  private offerReplacements(task: Task, forPending: Pending): void {
    this.api
      .replacements(String(task.id))
      .then((items) => {
        if (this.state.pending !== forPending || !items?.length) return;
        this.clearTimer();
        this.seq += 1;
        this.set({ alts: { items, taken: [], minutes: 0, locked: false }, pending: { ...forPending, ms: ALTS_MS, seq: this.seq } });
        this.timer = setTimeout(() => void this.commit(), ALTS_MS);
      })
      .catch(() => undefined);
  }

  /** Ein Tipp holt den Vorschlag auf heute, ein zweiter nimmt ihn wieder runter. */
  takeAlt(id: string): void {
    const alts = this.state.alts;
    const item = alts?.items.find((t) => String(t.id) === id);
    if (!alts || !item) return;
    const minutes = Number(item.duration) || 0;
    if (alts.taken.includes(id)) {
      this.send("not-today", [id]);
      this.set({ alts: { ...alts, taken: alts.taken.filter((t) => t !== id), minutes: alts.minutes - minutes } });
      return;
    }
    // Die Verschiebung jetzt abschicken, der Hinweis bleibt für weitere Ersatz-Aufgaben stehen
    const p = this.state.pending;
    if (p) {
      this.clearTimer();
      this.snapshot = null;
      this.state = { ...this.state, pending: null };
      this.send(p.action, p.ids);
    }
    this.send("to-today", [id]);
    this.set({ alts: { ...alts, taken: [...alts.taken, id], minutes: alts.minutes + minutes, locked: true } });
  }

  closeAlts(): void {
    this.set({ alts: null });
  }

  undo(): void {
    if (!this.state.pending || !this.snapshot) return;
    this.clearTimer();
    this.set({ ...this.snapshot, pending: null, alts: null });
    this.snapshot = null;
  }

  /** Wartende Aktion sofort senden. */
  commit(): Promise<void> {
    const p = this.state.pending;
    if (!p) return Promise.resolve();
    this.clearTimer();
    this.snapshot = null;
    this.set({ pending: null, alts: this.state.alts?.locked ? this.state.alts : null });
    return this.sendAll(p.action, p.ids);
  }

  private send(action: TaskAction, ids: string[]): void {
    void this.sendAll(action, ids);
  }

  private sendAll(action: TaskAction, ids: string[]): Promise<void> {
    return Promise.allSettled(ids.map((id) => this.api.action(action, id))).then((results) => {
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) this.set({ error: `${failed} von ${ids.length} Aufgaben konnten nicht aktualisiert werden.` });
      return this.load();
    });
  }

  /** App geht in den Hintergrund oder wird geschlossen: wartende Aktion sofort mit keepalive senden. */
  flush(): void {
    const p = this.state.pending;
    if (!p) return;
    this.clearTimer();
    this.snapshot = null;
    this.set({ pending: null, alts: null });
    p.ids.forEach((id) => {
      if (!this.api.sendOnClose(p.action, id)) void this.api.action(p.action, id).catch(() => undefined);
    });
  }

  private update(id: string, change: (t: Task) => Task): Task | null {
    let updated: Task | null = null;
    const map = (list: Task[] | null) =>
      list?.map((t) => {
        if (String(t.id) !== id) return t;
        updated = change(t);
        return updated;
      }) ?? null;
    this.set({ today: map(this.state.today), long: map(this.state.long), all: map(this.state.all) });
    return updated;
  }

  private save(id: string, body: Partial<Task>, message = "Änderung konnte nicht gespeichert werden."): void {
    this.api.putTask(id, body).catch(() => {
      this.set({ error: message });
      void this.load();
    });
  }

  toggleSubtask(taskId: string, subId: string): void {
    const task = this.update(taskId, (t) => ({
      ...t,
      subtasks: (t.subtasks ?? []).map((s) => (String(s.id) === subId ? { ...s, done: !s.done } : s)),
    }));
    if (task) this.save(taskId, { subtasks: (task as Task).subtasks });
  }

  /** Details-Dialog: Unteraufgaben (eine pro Zeile) und Notiz. */
  saveDetails(id: string, subtasksText: string, notiz: string): void {
    const old = this.find(id)?.subtasks;
    const subtasks = linesToSubtasks(subtasksText, old);
    const note = notiz.trim();
    if (!this.update(id, (t) => ({ ...t, notiz: note || null, subtasks }))) return;
    this.save(id, { notiz: note, subtasks });
  }

  setDeadline(id: string, value: string): void {
    if (!this.update(id, (t) => ({ ...t, deadline: value || null }))) return;
    this.save(id, { deadline: value || "" }, "Deadline konnte nicht gespeichert werden.");
  }

  /** Löschen hat schon eine Rückfrage und geht sofort raus. */
  remove(id: string): void {
    const drop = (list: Task[] | null) => list?.filter((t) => String(t.id) !== id) ?? null;
    this.set({ today: drop(this.state.today), long: drop(this.state.long), all: drop(this.state.all) });
    this.api
      .deleteTask(id)
      .catch(() => this.set({ error: "Löschen fehlgeschlagen." }))
      .finally(() => void this.load());
  }

  private tmpId(): string {
    this.tmp += 1;
    return `tmp-${Date.now()}-${this.tmp}`;
  }

  /** Schnelleingabe Einmalig. Neue To-dos erscheinen sofort, mit vorläufiger ID bis der Server antwortet. */
  quickAdd(input: string): void {
    const entries = parseQuick(input);
    if (!entries.length) return;
    const long = this.state.long ?? [];
    const maxOrder = long.reduce((m, t) => Math.max(m, t.ordnung ?? 0), 0);
    const created: Task[] = entries.map((e, i) => ({
      ...e,
      id: this.tmpId(),
      today: 0,
      longTerm: true,
      spontan: false,
      dueDate: null,
      ordnung: maxOrder + 1000 * (i + 1),
    }));
    this.set({ long: [...long, ...created] });
    void Promise.allSettled(
      created.map((t) =>
        this.api.createTask({ name: t.name, spontan: false, longTerm: true, deadline: t.deadline, kontext: t.kontext, ordnung: t.ordnung }),
      ),
    ).then((results) => {
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) this.set({ error: `${failed} von ${created.length} To-dos konnten nicht angelegt werden.` });
      return this.load();
    });
  }

  /** Evergreen-Chip: Kopie mit Kontext und offenen Unteraufgaben auf heute, oben bei den Spontanen. */
  evergreenToToday(id: string): void {
    const ev = [...this.state.evergreens, ...(this.state.all ?? [])].find((t) => t.evergreen && String(t.id) === id);
    if (!ev) return;
    const copy = {
      name: ev.name,
      kontext: ev.kontext ?? "privat",
      subtasks: (ev.subtasks ?? []).map((s) => ({ ...s, done: false })),
    };
    const today = this.state.today ?? [];
    this.set({ today: [...today, { ...copy, id: this.tmpId(), spontan: true, today: 1, ordnung: slotOrdnung(today, 0), dueDate: null }] });
    this.api
      .createTask({ ...copy, spontan: true })
      .catch(() => this.set({ error: "Konnte nicht auf heute gesetzt werden." }))
      .finally(() => void this.load());
  }

  /**
   * Ziehen: neue Ordnung aus den Nachbarn an der Zielstelle (in Einmalig immer hinten, die Anzeige sortiert
   * dort nach Fälligkeit). Von Einmalig nach Heute setzt today = 1,
   * zurück nach Einmalig dürfen nur einmalige Aufgaben. Gibt false zurück, wenn der Zug nicht erlaubt ist.
   */
  move(id: string, to: ListKey, index: number): boolean {
    const from = this.listOf(id);
    const task = this.find(id);
    if (!from || !task || (to === "long" && !task.longTerm)) return false;
    const target = (to === "today" ? this.openToday() : (this.state.long ?? [])).filter((t) => String(t.id) !== id);
    // Einmalig sortiert sich selbst, dort kommt die Aufgabe einfach hinten an
    const at = to === "long" ? target.length : Math.max(0, Math.min(index, target.length));
    const ordnung = neighborOrdnung(target[at - 1]?.ordnung, target[at]?.ordnung);
    const moved: Task = { ...task, ordnung, today: to === "today" ? 1 : 0 };
    target.splice(at, 0, moved);
    const rest = (key: ListKey) => (this.state[key] ?? []).filter((t) => String(t.id) !== id);
    this.set(to === "today" ? { today: target, long: from === "long" ? rest("long") : this.state.long } : { long: target, today: from === "today" ? rest("today") : this.state.today });
    this.save(id, { ordnung, today: moved.today }, "Verschieben konnte nicht gespeichert werden.");
    return true;
  }

  /** Dialog Neu/Bearbeiten in Alle. Wie bisher erst nach der Antwort des Servers schließen, bei Fehler offen lassen. */
  async saveTask(id: string | null, form: TaskForm): Promise<boolean> {
    const kontext = this.state.allKontext;
    const task = id ? this.find(id) : undefined;
    try {
      if (id && task) await this.api.putTask(id, editBody(form, task, kontext, linesToSubtasks(form.subtasks, task.subtasks)));
      else await this.api.createTask(createBody(form, kontext, linesToSubtasks(form.subtasks)));
    } catch {
      this.set({ error: id ? "Speichern fehlgeschlagen." : "Anlegen fehlgeschlagen." });
      return false;
    }
    void this.load();
    return true;
  }

  /** Evergreens in Alle anlegen. Sichtbar wird, was zum gewählten Kontext passt. */
  addEvergreens(input: string): void {
    const entries = parseEvergreens(input, this.state.allKontext);
    if (!entries.length) return;
    const visible: Task[] = entries.filter((e) => e.kontext === this.state.allKontext).map((e) => ({ ...e, id: this.tmpId(), evergreen: true }));
    this.set({ all: [...(this.state.all ?? []), ...visible] });
    void Promise.allSettled(entries.map((e) => this.api.createTask({ name: e.name, evergreen: true, kontext: e.kontext }))).then((results) => {
      if (results.some((r) => r.status === "rejected")) this.set({ error: "Nicht alle Evergreens konnten angelegt werden." });
      return this.load();
    });
  }

  dismissError(): void {
    this.set({ error: null });
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
