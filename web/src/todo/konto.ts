/** Fachlogik für Konto: Bedarf, Rückstand, Benachrichtigungen, Planta. Übernommen aus todo/frontend/js/main.js. */

import { daysUntil } from "./dates";
import type { Notification, Task } from "./types";

const WEEKDAYS = ["so", "mo", "di", "mi", "do", "fr", "sa"];

/** Rhythmus in Tagen: 7 → 7, do → 7, 15. und eom → ein Monat, 0 oder leer → einmalig (null). */
export function intervalDays(rhythm: string | number | null | undefined): number | null {
  const r = String(rhythm ?? "")
    .trim()
    .toLowerCase();
  if (/^\d+$/.test(r)) return Number(r) > 0 ? Number(r) : null;
  if (/^\d{1,2}\.$/.test(r) || r === "eom") return 30.44;
  if (/^[a-zäöü]+$/.test(r) && WEEKDAYS.includes(r.slice(0, 2))) return 7;
  return null;
}

export function formatMinutes(value: number): string {
  return value.toLocaleString("de-DE", { maximumFractionDigits: 1 });
}

export interface Limits {
  dailyLimit: number;
  maxLimit: number;
}

/** Ein Limit ändern: Das Maximum bleibt mindestens so groß wie das tägliche Limit, das andere zieht mit. */
export function limits(alt: Limits, patch: Partial<Limits>): Limits {
  const next = { ...alt, ...patch };
  return patch.maxLimit === undefined ? { ...next, maxLimit: Math.max(next.maxLimit, next.dailyLimit) } : { ...next, dailyLimit: Math.min(next.dailyLimit, next.maxLimit) };
}

/** Auswahl für „Abend ab“: volle Viertelstunden, wie die API sie annimmt (02:00 bis 23:45). */
export const ABEND_ZEITEN = Array.from({ length: 88 }, (_, i) => `${String(2 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

export interface DemandItem {
  task: Task;
  perDay: number;
}

export interface Demand {
  items: DemandItem[];
  total: number;
  /** Aufgerundeter Bedarf, Vorschlag fürs Limit. */
  needed: number;
  over: boolean;
}

/** Durchschnittliche Minuten pro Tag der wiederkehrenden privaten Aufgaben: Dauer geteilt durch Rhythmus. */
export function demand(tasks: Task[], daily: number): Demand {
  const all = tasks
    .filter((t) => !t.spontan && !t.longTerm && Number(t.duration) > 0)
    .map((task) => ({ task, days: intervalDays(task.rhythm) }))
    .filter((x): x is { task: Task; days: number } => x.days !== null)
    .map(({ task, days }) => ({ task, perDay: Number(task.duration) / days }))
    .sort((a, b) => b.perDay - a.perDay);
  const total = all.reduce((sum, x) => sum + x.perDay, 0);
  return { items: all.slice(0, 8), total, needed: Math.ceil(total), over: total > daily };
}

/** Überfällige wiederkehrende Aufgaben, die nicht auf heute stehen. */
export function backlog(tasks: Task[], now: number = Date.now()): { count: number; minutes: number } {
  const overdue = tasks.filter(
    (t) => !t.spontan && !t.longTerm && !t.evergreen && t.today !== 1 && t.dueDate && daysUntil(t.dueDate, now) < 0,
  );
  return { count: overdue.length, minutes: overdue.reduce((sum, t) => sum + (Number(t.duration) || 0), 0) };
}

export function redistributeText(r: { moved: number; until: string | null }): string {
  if (!r.moved) return "Nichts überfällig.";
  const until = r.until ? new Date(`${r.until.slice(0, 10)}T12:00`).toLocaleDateString("de-DE", { day: "numeric", month: "numeric" }) : "";
  return `${r.moved} Aufgaben bis ${until} verteilt.`;
}

export function plantaText(r: { faellig?: number | null; neu?: number; entfernt?: number } | null): string {
  if (r?.faellig == null) return "Verbunden.";
  return r.faellig ? `${r.faellig} Pflanzenaufgaben auf heute (${r.neu ?? 0} neu, ${r.entfernt ?? 0} entfernt).` : "Heute ist nichts zu gießen oder zu düngen.";
}

export const NOTIF_DAYS: Record<string, string> = { taeglich: "Täglich", werktags: "Mo–Fr", wochenende: "Sa–So" };
export const NOTIF_KINDS: Record<string, string> = { morgen: "ASAP und Deadlines", offen: "Was noch offen ist", aufwand: "Aufwand heute" };

/** Wie die alte App: unbekannte Werte auf den ersten Eintrag, Uhrzeit auf 15 Minuten abgerundet. */
export function cleanNotification(n: Partial<Notification>): Notification {
  const pick = (map: Record<string, string>, v: string | undefined) => (v && Object.hasOwn(map, v) ? v : Object.keys(map)[0]);
  const time = /^\d{2}:\d{2}$/.test(n.time ?? "") ? (n.time as string) : "07:30";
  const [h, m] = time.split(":").map(Number);
  return { time: `${String(h).padStart(2, "0")}:${String(m - (m % 15)).padStart(2, "0")}`, days: pick(NOTIF_DAYS, n.days), kind: pick(NOTIF_KINDS, n.kind) };
}
