/** Reine Fachlogik der Heute-Ansicht, ohne React. Übernommen aus todo/frontend/js/main.js. */

import { daysUntil, formatDay, parseIso, shortDays } from "./dates";
import type { DoneItem, Profile, Subtask, Task } from "./types";

/** Standardreihenfolge wie im Backend (ordering.py): Spontanes oben, Serien in der Mitte, Einmaliges unten. */
export function orderGroup(t: Task): number {
  if (t.spontan) return 0;
  return t.longTerm ? 2 : 1;
}

/** Ordnung für eine neue Aufgabe: ans Ende ihrer Gruppe, vor die nächste. */
export function slotOrdnung(list: Task[], group: number): number {
  const lo = list.filter((t) => orderGroup(t) <= group && t.ordnung != null).map((t) => t.ordnung as number);
  const hi = list.filter((t) => orderGroup(t) > group && t.ordnung != null).map((t) => t.ordnung as number);
  if (!lo.length && !hi.length) return 1000;
  if (!lo.length) return Math.min(...hi) - 1000;
  if (!hi.length) return Math.max(...lo) + 1000;
  const low = Math.max(...lo);
  const high = Math.min(...hi);
  return low < high ? (low + high) / 2 : low + 1;
}

export function sortByOrdnung(items: Task[]): Task[] {
  return [...items].sort((a, b) => (a.ordnung ?? Infinity) - (b.ordnung ?? Infinity));
}

export const isWork = (t: { kontext?: string }) => (t.kontext ?? "privat") === "arbeit";

/** Rechte Spalte einer Zeile in Heute: Deadline, Überfälligkeit, Dauer. */
export interface Meta {
  text: string;
  kind: "chip" | "chip-hot" | "overdue" | "muted";
}

export function todayMeta(t: Task, now: number = Date.now()): Meta[] {
  const meta: Meta[] = [];
  if (t.deadline) {
    const days = daysUntil(t.deadline, now);
    meta.push({ text: shortDays(days), kind: days <= 2 ? "chip-hot" : "chip" });
  } else if (t.dueDate && daysUntil(t.dueDate, now) < 0) {
    meta.push({ text: `${daysUntil(t.dueDate, now)}d`, kind: "overdue" });
  }
  if (!isWork(t) && t.duration) meta.push({ text: `${t.duration}m`, kind: "muted" });
  return meta;
}

export function subProgress(subs: Subtask[] = []): { done: number; total: number; pct: number } {
  const done = subs.filter((s) => s.done).length;
  return { done, total: subs.length, pct: subs.length ? Math.round((100 * done) / subs.length) : 0 };
}

export const hasDetail = (t: Task) => (t.subtasks?.length ?? 0) > 0 || !!t.notiz;

/** „· 3 von 7“ neben dem Datum: erledigt von allem, was heute ansteht. */
export function progressText(open: number, done: number): string {
  const total = open + done;
  return total ? `· ${done} von ${total}` : "";
}

/** Hinweis in Heute, solange ein Urlaub ansteht oder läuft. */
export function vacationText(p: Profile | null, now: number = Date.now()): string | null {
  if (!p?.vacationFrom || !p.vacationTo || daysUntil(p.vacationTo, now) < 0) return null;
  const from = p.vacationFrom;
  const to = p.vacationTo;
  const days = daysUntil(to, now) - daysUntil(from, now) + 1;
  return daysUntil(from, now) <= 0
    ? `Urlaub bis ${formatDay(parseIso(to))}, danach rücken die Fälligkeiten um ${days} Tage`
    : `Urlaub ab ${formatDay(parseIso(from))} bis ${formatDay(parseIso(to))}`;
}

/** Nachfrage vor dem Abhaken, wenn noch Unteraufgaben offen sind. Null = keine Nachfrage nötig. */
export function openStepsQuestion(t: Task): string | null {
  const open = (t.subtasks ?? []).filter((s) => !s.done);
  if (!open.length) return null;
  const what = open.length === 1 ? `Noch 1 Schritt offen (${open[0].name})` : `Noch ${open.length} Schritte offen`;
  return `${what}. Trotzdem erledigt?`;
}

export function toDoneItem(t: Task): DoneItem {
  return { id: String(t.id), name: t.name, kontext: t.kontext ?? "privat" };
}

/** Text der Notiz in Stücke zerlegt, Links klickbar. */
export function linkParts(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<]+/g)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at) });
    parts.push({ text: m[0], href: m[0] });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
