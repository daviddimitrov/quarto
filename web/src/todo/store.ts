/**
 * Zustand der Heute-Ansicht mit Optimistic UI wie in der bisherigen App:
 * sofort den Cache zeigen, im Hintergrund neu laden, Aktionen erst nach 5 Sekunden senden.
 */

import type { TaskAction, TodoApi } from "./api";
import { linesToSubtasks, neighborOrdnung, orderGroup, parseQuick, slotOrdnung, sortByOrdnung, toDoneItem, type AufbruchPlan } from "./logic";
import type { DoneItem, Profile, Task } from "./types";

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

type Snapshot = Pick<TodoState, "today" | "long" | "done">;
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
    this.state = {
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
    this.listeners.forEach((fn) => fn());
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

  /** Offene Aufgaben von Heute, in der Reihenfolge der Ordnung. */
  openToday(): Task[] {
    return sortByOrdnung(this.state.today ?? []);
  }

  find(id: string): Task | undefined {
    return [...(this.state.today ?? []), ...(this.state.long ?? [])].find((t) => String(t.id) === id);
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
    const fromToday = this.listOf(ids[0]) === "today";
    this.snapshot = { today: this.state.today, long: this.state.long, done: this.state.done };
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

    this.seq += 1;
    const pending: Pending = { action, ids, label: `${UNDO_LABELS[action]}: ${first?.name ?? ""}`, ms: UNDO_MS, seq: this.seq };
    this.set({ today, long, done: this.state.done, pending, alts: null });
    this.timer = setTimeout(() => void this.commit(), UNDO_MS);
    if (first && fromToday && ids.length === 1 && REPLACE_ACTIONS.includes(action)) this.offerReplacements(first, pending);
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
    this.set({ today: map(this.state.today), long: map(this.state.long) });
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
    this.set({ today: drop(this.state.today), long: drop(this.state.long) });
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
    const ev = this.state.evergreens.find((t) => String(t.id) === id);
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
   * Ziehen: neue Ordnung aus den Nachbarn an der Zielstelle. Von Einmalig nach Heute setzt today = 1,
   * zurück nach Einmalig dürfen nur einmalige Aufgaben. Gibt false zurück, wenn der Zug nicht erlaubt ist.
   */
  move(id: string, to: ListKey, index: number): boolean {
    const from = this.listOf(id);
    const task = this.find(id);
    if (!from || !task || (to === "long" && !task.longTerm)) return false;
    const target = (to === "today" ? this.openToday() : (this.state.long ?? [])).filter((t) => String(t.id) !== id);
    const at = Math.max(0, Math.min(index, target.length));
    const ordnung = neighborOrdnung(target[at - 1]?.ordnung, target[at]?.ordnung);
    const moved: Task = { ...task, ordnung, today: to === "today" ? 1 : 0 };
    target.splice(at, 0, moved);
    const rest = (key: ListKey) => (this.state[key] ?? []).filter((t) => String(t.id) !== id);
    this.set(to === "today" ? { today: target, long: from === "long" ? rest("long") : this.state.long } : { long: target, today: from === "today" ? rest("today") : this.state.today });
    this.save(id, { ordnung, today: moved.today }, "Verschieben konnte nicht gespeichert werden.");
    return true;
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
