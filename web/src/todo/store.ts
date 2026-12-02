/**
 * Zustand der Heute-Ansicht mit Optimistic UI wie in der bisherigen App:
 * sofort den Cache zeigen, im Hintergrund neu laden, Aktionen erst nach 5 Sekunden senden.
 */

import type { TaskAction, TodoApi } from "./api";
import { sortByOrdnung, toDoneItem } from "./logic";
import type { DoneItem, Profile, Task } from "./types";

export const UNDO_MS = 5000;

const UNDO_LABELS: Record<TaskAction, string> = {
  done: "Erledigt",
  "not-today": "Nicht heute",
  "to-today": "Auf heute",
  tomorrow: "Auf morgen",
  "next-week": "Nächste Woche",
};

export interface Pending {
  action: TaskAction;
  ids: string[];
  label: string;
  /** Zählt hoch, damit die Oberfläche den Balken bei einer neuen Aktion neu startet. */
  seq: number;
}

export interface TodoState {
  today: Task[] | null;
  done: DoneItem[];
  profile: Profile | null;
  pending: Pending | null;
  error: string | null;
}

type Api = Pick<TodoApi, "today" | "done" | "profile" | "action" | "putTask" | "sendOnClose">;

interface Snapshot {
  today: Task[] | null;
  done: DoneItem[];
}

export class TodoStore {
  private state: TodoState;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private snapshot: Snapshot | null = null;
  private seq = 0;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly api: Api,
    private readonly cacheKey: string,
    private readonly storage: Storage | null = safeStorage(),
  ) {
    this.state = {
      today: this.read<Task[]>("today"),
      done: this.read<DoneItem[]>("done") ?? [],
      profile: this.read<Profile>("profile"),
      pending: null,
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
    if ("today" in patch) this.write("today", this.state.today);
    if ("done" in patch) this.write("done", this.state.done);
    if ("profile" in patch) this.write("profile", this.state.profile);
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
    this.loading ??= Promise.all([this.api.today(), this.api.done(), this.api.profile()])
      .then(([today, done, profile]) => {
        if (!this.state.pending) this.set({ today, done, profile });
      })
      .catch(() => {
        /* Funkloch: der Cache bleibt stehen, der nächste Sync versucht es wieder */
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
    return this.state.today?.find((t) => String(t.id) === id);
  }

  /** Abhaken: wirkt sofort, geht aber erst nach 5 Sekunden an den Server. */
  run(action: TaskAction, ids: string[]): void {
    void this.commit();
    const first = this.find(ids[0]);
    this.snapshot = { today: this.state.today, done: this.state.done };
    const has = (t: { id: string }) => ids.includes(String(t.id));
    const today = this.state.today ?? [];
    const patch: Partial<TodoState> = { today: today.filter((t) => !has(t)) };
    if (action === "done") patch.done = [...this.state.done, ...today.filter(has).map(toDoneItem)];
    this.seq += 1;
    patch.pending = { action, ids, label: `${UNDO_LABELS[action]}: ${first?.name ?? ""}`, seq: this.seq };
    this.set(patch);
    this.timer = setTimeout(() => this.commit(), UNDO_MS);
  }

  undo(): void {
    if (!this.state.pending || !this.snapshot) return;
    this.clearTimer();
    this.set({ ...this.snapshot, pending: null });
    this.snapshot = null;
  }

  /** Wartende Aktion sofort senden. */
  commit(): Promise<void> {
    const p = this.state.pending;
    if (!p) return Promise.resolve();
    this.clearTimer();
    this.snapshot = null;
    this.set({ pending: null });
    return Promise.allSettled(p.ids.map((id) => this.api.action(p.action, id))).then((results) => {
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) this.set({ error: `${failed} von ${p.ids.length} Aufgaben konnten nicht aktualisiert werden.` });
      return this.load();
    });
  }

  /** App geht in den Hintergrund oder wird geschlossen: wartende Aktion sofort mit keepalive senden. */
  flush(): void {
    const p = this.state.pending;
    if (!p) return;
    this.clearTimer();
    this.snapshot = null;
    this.set({ pending: null });
    p.ids.forEach((id) => {
      if (!this.api.sendOnClose(p.action, id)) void this.api.action(p.action, id).catch(() => undefined);
    });
  }

  toggleSubtask(taskId: string, subId: string): void {
    const task = this.find(taskId);
    if (!task) return;
    const subtasks = (task.subtasks ?? []).map((s) => (String(s.id) === subId ? { ...s, done: !s.done } : s));
    this.set({ today: (this.state.today ?? []).map((t) => (t === task ? { ...t, subtasks } : t)) });
    this.api.putTask(taskId, { subtasks }).catch(() => {
      this.set({ error: "Änderung konnte nicht gespeichert werden." });
      void this.load();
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
