/**
 * Zustand von Heute und Alle mit Optimistic UI wie in der bisherigen App:
 * sofort den Cache zeigen, im Hintergrund neu laden, Aktionen erst nach 5 Sekunden senden.
 *
 * Ohne Netz: Änderungen kommen in eine Warteschlange (im localStorage, übersteht auch das Schließen der App)
 * und gehen der Reihe nach raus, sobald wieder Netz da ist. Jede Änderung trägt eine Kennung (`op`),
 * Auf heute/Nicht heute schicken das Ziel statt umzuschalten. So schadet doppeltes Senden nicht.
 */

import { createBody, editBody, parseEvergreens, shiftedDue, type TaskForm, type TodoView } from "./alle";
import { isoDate, startOfToday } from "./dates";
import { ApiError, OfflineError, errorText, type TaskAction, type TodoApi } from "./api";
import { gehoertAufHeute, linesToSubtasks, neighborOrdnung, orderGroup, parseQuick, slotOrdnung, sortToday, toDoneItem, type AufbruchPlan } from "./logic";
import type { Glueck } from "./gluecksmomente";
import type { Bauchtagebuch } from "./bauchtagebuch";
import type { Tagebuch } from "./tagebuch";
import type { Plan } from "./morgen";
import type { Bestellung, DoneItem, Kontext, Profile, Tageszeit, Task, TaskPatch } from "./types";
import { darf } from "../rechte";

export const UNDO_MS = 5000;
/** Älter als das, gilt eine laufende Ladung als hängend (App war im Hintergrund) und es wird neu geladen. */
const FRESH_LOAD_MS = 5000;
/** Ohne Netz alle 20 Sekunden ein neuer Versuch. */
export const RETRY_MS = 20_000;

/** Eine Änderung, die noch zum Server muss. */
export type QueuedOp =
  | { op: string; kind: "action"; action: TaskAction; id: string }
  | { op: string; kind: "put"; id: string; body: TaskPatch; message: string }
  | { op: string; kind: "create"; body: Record<string, unknown>; message: string }
  | { op: string; kind: "delete"; id: string };

export function newOp(): string {
  return crypto.randomUUID().replace(/-/g, "");
}
/** Mit Ersatz-Vorschlägen bleibt mehr Zeit zum Lesen und Auswählen. */
export const ALTS_MS = 20000;

const UNDO_LABELS: Record<TaskAction, string> = {
  done: "Erledigt",
  undone: "Wieder öffnen",
  yesterday: "Am Vortag erledigt",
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
  glueck: Glueck | null;
  tagebuch: Tagebuch | null;
  bauch: Bauchtagebuch | null;
  bestellungen: Bestellung[] | null;
  plan: Plan | null;
  pending: Pending | null;
  alts: Alts | null;
  error: string | null;
  /** Letzter Versuch ging nicht durch, Änderungen warten. */
  offline: boolean;
  /** Änderungen in der Warteschlange. */
  queued: number;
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
  | "glueck"
  | "tagebuch"
  | "bauch"
  | "bestellungen"
  | "plan"
  | "replacements"
  | "action"
  | "putTask"
  | "createTask"
  | "deleteTask"
  | "sendOnClose"
>;

type Snapshot = Pick<TodoState, "today" | "long" | "done" | "all">;
type ListKey = "today" | "long";

const CACHED = ["today", "long", "evergreens", "done", "profile", "aufbruch", "glueck", "tagebuch", "bauch", "bestellungen", "plan"] as const;

const settle = <T>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

export class TodoStore {
  private state: TodoState;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: Snapshot | null = null;
  private seq = 0;
  private tmp = 0;
  private loading: Promise<void> | null = null;
  private loadStarted = 0;
  private loadGen = 0;
  private queue: QueuedOp[];
  private sending: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;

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
      glueck: this.read<Glueck>("glueck"),
      tagebuch: this.read<Tagebuch>("tagebuch"),
      bauch: this.read<Bauchtagebuch>("bauch"),
      bestellungen: this.read<Bestellung[]>("bestellungen"),
      plan: this.read<Plan>("plan"),
      pending: null,
      alts: null,
      error: null,
      offline: false,
      queued: 0,
    };
    this.queue = this.read<QueuedOp[]>("queue") ?? [];
    this.state.queued = this.queue.length;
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

  setGlueck(glueck: Glueck): void {
    this.set({ glueck });
  }

  setTagebuch(tagebuch: Tagebuch): void {
    this.set({ tagebuch });
  }

  setBauch(bauch: Bauchtagebuch): void {
    this.set({ bauch });
  }

  setBestellungen(bestellungen: Bestellung[]): void {
    this.set({ bestellungen });
  }

  setPlan(plan: Plan): void {
    this.set({ plan });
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
    // Konten ohne To-Do (Rolle, siehe rollen.json) laden keine Aufgaben, die API würde ohnehin ablehnen
    if (this.state.pending || !darf("todo")) return Promise.resolve();
    // Erst die Warteschlange leeren, sonst käme der alte Stand vom Server zurück. Danach lädt sie selbst neu.
    if (this.queue.length) return this.drain();
    const main = this.loadMain();
    return this.state.view === "alle" ? Promise.all([main, this.loadAll()]).then(() => undefined) : main;
  }

  private loadMain(): Promise<void> {
    // Eine laufende Ladung nur mitnehmen, wenn sie frisch ist: iOS friert Anfragen im Hintergrund ein, die hingen sonst bis zum Timeout
    if (this.loading && Date.now() - this.loadStarted < FRESH_LOAD_MS) return this.loading;
    const gen = ++this.loadGen;
    this.loadStarted = Date.now();
    // Jede Liste erscheint, sobald ihre Antwort da ist. Was nicht kam (Funkloch), bleibt aus dem Cache stehen.
    const take = <T>(p: Promise<T>, patch: (v: T) => Partial<TodoState>) =>
      settle(p).then((v) => {
        if (v && gen === this.loadGen && !this.state.pending && !this.queue.length) this.set(patch(v));
      });
    this.loading = Promise.all([
      take(this.api.today(), (today) => ({ today })),
      take(this.api.long(), (long) => ({ long })),
      take(this.api.done(), (done) => ({ done })),
      take(this.api.profile(), (profile) => ({ profile })),
      take(this.api.evergreens(), (evergreens) => ({ evergreens })),
      take(this.api.aufbruch(), (aufbruch) => ({ aufbruch: aufbruch.plan })),
      take(this.api.glueck(), (glueck) => ({ glueck })),
      take(this.api.tagebuch(), (tagebuch) => ({ tagebuch })),
      take(this.api.bauch(), (bauch) => ({ bauch })),
      take(this.api.bestellungen(), (bestellungen) => ({ bestellungen })),
      take(this.api.plan(), (plan) => ({ plan })),
    ])
      .then(() => undefined)
      .finally(() => {
        if (gen === this.loadGen) this.loading = null;
      });
    return this.loading;
  }

  /** Liste in Alle für den gewählten Kontext. */
  private loadAll(): Promise<void> {
    const kontext = this.state.allKontext;
    return settle(this.api.all(kontext)).then((all) => {
      if (all && !this.state.pending && !this.queue.length && this.state.allKontext === kontext) this.set({ all });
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

  /** Offene Aufgaben von Heute, sortiert wie in sortToday. */
  openToday(): Task[] {
    return sortToday(this.state.today ?? []);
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
    } else if (action === "done" || action === "yesterday") {
      // Am Vortag Erledigtes zählt nicht in die Erledigt-Liste von heute
      const finished = action === "done" ? [...today, ...long].filter(has).map(toDoneItem) : [];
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

  /** Heute Erledigtes wieder öffnen: steht sofort wieder in Heute. */
  reopen(id: string): void {
    const p = this.state.pending;
    // Noch nicht gesendet: dasselbe wie Rückgängig
    if (p?.action === "done" && p.ids.includes(id)) {
      this.undo();
      return;
    }
    const task = this.state.done.find((d) => d.id === id)?.task;
    if (!task) return;
    void this.commit();
    this.set({ today: [...(this.state.today ?? []), task], done: this.state.done.filter((d) => d.id !== id) });
    this.send("undone", [id]);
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
    return this.enqueue(ids.map((id) => ({ op: newOp(), kind: "action", action, id })));
  }

  /** App geht in den Hintergrund oder wird geschlossen: wartende Aktion sofort mit keepalive senden. */
  flush(): void {
    const p = this.state.pending;
    if (!p) return;
    this.clearTimer();
    this.snapshot = null;
    this.set({ pending: null, alts: null });
    // Erst merken, dann abschicken: Kommt der keepalive-Request nicht an, geht die Änderung beim nächsten Start raus.
    // Kommt er an, erkennt der Server die Kennung beim zweiten Mal wieder.
    const ops: QueuedOp[] = p.ids.map((id) => ({ op: newOp(), kind: "action", action: p.action, id }));
    this.queue = [...this.queue, ...ops];
    this.saveQueue();
    for (const o of ops) if (o.kind === "action") this.api.sendOnClose(o.action, o.id, o.op);
  }

  // ---------- Warteschlange ----------

  private saveQueue(): void {
    this.write("queue", this.queue);
    if (this.state.queued !== this.queue.length) this.set({ queued: this.queue.length });
  }

  private enqueue(ops: QueuedOp[]): Promise<void> {
    if (!ops.length) return Promise.resolve();
    this.queue = [...this.queue, ...ops];
    this.saveQueue();
    return this.drain();
  }

  private sendOp(o: QueuedOp): Promise<unknown> {
    switch (o.kind) {
      case "action":
        return this.api.action(o.action, o.id, o.op);
      case "put":
        return this.api.putTask(o.id, o.body);
      case "create":
        return this.api.createTask({ ...o.body, op: o.op });
      case "delete":
        return this.api.deleteTask(o.id);
    }
  }

  private failText(o: QueuedOp): string {
    if (o.kind === "put" || o.kind === "create") return o.message;
    if (o.kind === "delete") return "Löschen fehlgeschlagen.";
    return `${UNDO_LABELS[o.action]} hat nicht geklappt.`;
  }

  /** Schickt die Warteschlange der Reihe nach. Ohne Netz bleibt alles liegen und wird später neu versucht. */
  drain(): Promise<void> {
    this.sending ??= this.sendQueue().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async sendQueue(): Promise<void> {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    let failed = 0;
    let last = "";
    while (this.queue.length) {
      const o = this.queue[0];
      try {
        await this.sendOp(o);
      } catch (err) {
        if (err instanceof OfflineError) {
          if (!this.state.offline) this.set({ offline: true });
          this.retry = setTimeout(() => void this.drain(), RETRY_MS);
          return;
        }
        // 404: die Aufgabe ist schon weg (z. B. vorher erledigt). Andere Fehler: Änderung verwerfen und melden.
        if (!(err instanceof ApiError && err.status === 404)) {
          failed += 1;
          last = this.failText(o);
        }
      }
      this.queue = this.queue.filter((q) => q.op !== o.op);
      this.saveQueue();
    }
    if (this.state.offline) this.set({ offline: false });
    if (failed) this.set({ error: failed === 1 ? last : `${failed} Änderungen nicht gespeichert` });
    await this.load();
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

  private save(id: string, body: TaskPatch, message = "Nicht gespeichert"): void {
    void this.enqueue([{ op: newOp(), kind: "put", id, body, message }]);
  }

  toggleSubtask(taskId: string, subId: string): void {
    const task = this.update(taskId, (t) => ({
      ...t,
      subtasks: (t.subtasks ?? []).map((s) => (String(s.id) === subId ? { ...s, done: !s.done } : s)),
    }));
    const done = (task as Task | null)?.subtasks?.find((s) => String(s.id) === subId)?.done;
    if (done !== undefined) this.save(taskId, { subtaskDone: { id: subId, done } });
  }

  /** Details-Dialog: Unteraufgaben (eine pro Zeile), Notiz, Tageszeit und „Nur zu Hause“. */
  saveDetails(id: string, subtasksText: string, notiz: string, tageszeit: Tageszeit | null, zuhause: boolean): void {
    const old = this.find(id)?.subtasks;
    const subtasks = linesToSubtasks(subtasksText, old);
    const note = notiz.trim();
    if (!this.update(id, (t) => ({ ...t, notiz: note || null, subtasks, tageszeit, zuhause }))) return;
    this.save(id, { notiz: note, subtasks, tageszeit, zuhause });
  }

  setDeadline(id: string, value: string): void {
    if (!this.update(id, (t) => ({ ...t, deadline: value || null }))) return;
    const task = this.state.long?.find((t) => String(t.id) === id);
    if (!task || !gehoertAufHeute(task)) {
      this.save(id, { deadline: value || "" }, "Nicht gespeichert");
      return;
    }
    const today = this.state.today ?? [];
    const ordnung = slotOrdnung(today, orderGroup(task));
    this.set({ today: [...today, { ...task, today: 1, ordnung }], long: this.state.long?.filter((t) => t !== task) ?? null });
    this.save(id, { deadline: value, today: 1, ordnung }, "Nicht gespeichert");
  }

  /** Serie ruhen lassen oder wieder einschalten. Ein abgelaufener Termin zählt dann ab heute, wie im Backend. */
  setInaktiv(id: string, inaktiv: boolean): void {
    void this.commit();
    const heute = isoDate(startOfToday());
    if (!this.update(id, (t) => ({ ...t, inaktiv, ...(inaktiv ? { today: 0 } : { dueDate: t.dueDate && t.dueDate > heute ? t.dueDate : heute }) }))) return;
    if (inaktiv) this.set({ today: this.state.today?.filter((t) => String(t.id) !== id) ?? null });
    this.save(id, { inaktiv });
  }

  /** Löschen hat schon eine Rückfrage und geht sofort raus. */
  remove(id: string): void {
    const drop = (list: Task[] | null) => list?.filter((t) => String(t.id) !== id) ?? null;
    this.set({ today: drop(this.state.today), long: drop(this.state.long), all: drop(this.state.all) });
    void this.enqueue([{ op: newOp(), kind: "delete", id }]);
  }

  private tmpId(): string {
    this.tmp += 1;
    return `tmp-${Date.now()}-${this.tmp}`;
  }

  /** Schnelleingabe Einmalig, Fälliges gleich auf Heute. Neue To-dos erscheinen sofort, mit vorläufiger ID bis der Server antwortet. */
  quickAdd(input: string): void {
    const entries = parseQuick(input);
    if (!entries.length) return;
    const long = this.state.long ?? [];
    const maxOrder = long.reduce((m, t) => Math.max(m, t.ordnung ?? 0), 0);
    const today = [...(this.state.today ?? [])];
    const created: Task[] = entries.map((e, i) => {
      const heute = gehoertAufHeute(e);
      const task = { ...e, id: this.tmpId(), today: heute ? 1 : 0, longTerm: true, spontan: false, dueDate: null, ordnung: heute ? slotOrdnung(today, 2) : maxOrder + 1000 * (i + 1) };
      if (heute) today.push(task);
      return task;
    });
    this.set({ today: this.state.today && today, long: [...long, ...created.filter((t) => !t.today)] });
    void this.enqueue(
      created.map((t) => ({
        op: newOp(),
        kind: "create",
        body: { name: t.name, spontan: false, longTerm: true, deadline: t.deadline, kontext: t.kontext, today: t.today, ordnung: t.ordnung },
        message: `${t.name} konnte nicht angelegt werden.`,
      })),
    );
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
    void this.enqueue([{ op: newOp(), kind: "create", body: { ...copy, spontan: true }, message: "Konnte nicht auf heute gesetzt werden." }]);
  }

  /**
   * Ziehen: neue Ordnung aus den Nachbarn an der Zielstelle (in Einmalig immer hinten, die Anzeige sortiert
   * dort nach Fälligkeit). Von Einmalig nach Heute setzt today = 1,
   * zurück nach Einmalig dürfen nur einmalige Aufgaben. Gibt false zurück, wenn der Zug nicht erlaubt ist.
   */
  /** `woche` gilt nur für Einmalig: true = „Diese Woche“, false = „Irgendwann“. */
  move(id: string, to: ListKey, index: number, woche?: boolean): boolean {
    const from = this.listOf(id);
    const task = this.find(id);
    if (!from || !task || (to === "long" && !task.longTerm)) return false;
    const target = (to === "today" ? this.openToday() : (this.state.long ?? [])).filter((t) => String(t.id) !== id);
    // Einmalig sortiert sich selbst, dort kommt die Aufgabe einfach hinten an
    const at = to === "long" ? target.length : Math.max(0, Math.min(index, target.length));
    const ordnung = neighborOrdnung(target[at - 1]?.ordnung, target[at]?.ordnung);
    const week = to === "long" && woche !== undefined ? { woche } : {};
    // Heute sortiert sich selbst, Gezogenes merkt sich seinen Vorgänger bis zur Nacht
    const nach = to === "today" ? String(target[at - 1]?.id ?? "oben") : null;
    const moved: Task = { ...task, ordnung, today: to === "today" ? 1 : 0, nach, ...week };
    target.splice(at, 0, moved);
    const rest = (key: ListKey) => (this.state[key] ?? []).filter((t) => String(t.id) !== id);
    this.set(to === "today" ? { today: target, long: from === "long" ? rest("long") : this.state.long } : { long: target, today: from === "today" ? rest("today") : this.state.today });
    this.save(id, { ordnung, today: moved.today, nach: nach ?? "", ...week }, "Nicht gespeichert");
    return true;
  }

  /** Dialog Neu/Bearbeiten in Alle. Wie bisher erst nach der Antwort des Servers schließen, bei Fehler offen lassen. */
  async saveTask(id: string | null, form: TaskForm): Promise<boolean> {
    const kontext = this.state.allKontext;
    const task = id ? this.find(id) : undefined;
    this.set({ error: null });
    try {
      if (id && task) await this.api.putTask(id, editBody(form, task, kontext, linesToSubtasks(form.subtasks, task.subtasks)));
      else await this.api.createTask(createBody(form, kontext, linesToSubtasks(form.subtasks)));
    } catch (e) {
      const fallback = e instanceof OfflineError ? "Keine Verbindung, nichts gespeichert." : id ? "Nicht gespeichert" : "Anlegen fehlgeschlagen.";
      this.set({ error: e instanceof ApiError && e.status >= 500 ? `${fallback} (Server ${e.status})` : errorText(e, fallback) });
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
