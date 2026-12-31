/** Reine Fachlogik der Heute-Ansicht, ohne React. Übernommen aus todo/frontend/js/main.js. */

import { addDays, daysUntil, isoDate, parseDeadline, parseIso, shortDays, spanText, startOfToday } from "./dates";
import type { AufbruchPlan, AufbruchStep, DoneItem, Subtask, Task } from "./types";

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

/**
 * Heute: morgens, ohne Tageszeit, abends; darin Prio (Arbeit und Spontanes wie ASAP, ohne Prio wie Niedrig),
 * dann Dauer aufsteigend (ohne Dauer zuerst). Von Hand Gezogenes steht unter seinem Vorgänger, auch über Tageszeiten.
 */
export function sortToday(items: Task[]): Task[] {
  const rank = (t: Task) => (t.tageszeit === "morgens" ? 0 : t.tageszeit === "abends" ? 2 : 1);
  const prio = (t: Task) => (isWork(t) || t.spontan ? 1 : (t.priorityLevel?.id ?? 4));
  const auto = sortByOrdnung(items).sort(
    (a, b) => rank(a) - rank(b) || prio(a) - prio(b) || (a.duration ?? 0) - (b.duration ?? 0),
  );
  const ids = new Set(items.map((t) => String(t.id)));
  // Vorgänger nicht mehr da (erledigt, verschoben): normaler Platz
  const pinned = (t: Task) => t.nach === "oben" || (!!t.nach && ids.has(t.nach));
  const out = auto.filter((t) => !pinned(t));
  let rest = auto.filter(pinned);
  // Gezogene einsetzen, bis keine mehr passt (Vorgänger kann selbst gezogen sein)
  for (let placed = true; rest.length && placed; ) {
    placed = false;
    rest = rest.filter((t) => {
      const at = t.nach === "oben" ? 0 : out.findIndex((o) => String(o.id) === t.nach) + 1;
      if (!at && t.nach !== "oben") return true;
      out.splice(at, 0, t);
      placed = true;
      return false;
    });
  }
  // shortcut: Kreis (A unter B, B unter A) landet hinten, kommt beim Ziehen kaum vor
  return [...out, ...rest];
}

/**
 * Einmalig ist immer sortiert: zuerst nach Fälligkeit (früheste oben, ohne Termin ans Ende),
 * bei gleichem Termin privat vor Arbeit, danach in der Reihenfolge des Anlegens.
 */
export function sortLong(items: Task[]): Task[] {
  // Gleiche Fälligkeit wie der Chip in der Zeile: Deadline, bei verschobenen Evergreen-Kopien der Zieltag.
  // Ein altes due_date ohne Chip (etwa von „Morgen“ in Alle) zählt nicht, sonst stünde die Zeile ohne Termin oben.
  const due = (t: Task) => t.deadline || (t.spontan && t.dueDate) || "9999-12-31";
  return [...items].sort(
    (a, b) =>
      due(a).localeCompare(due(b)) ||
      Number(isWork(a)) - Number(isWork(b)) ||
      (a.ordnung ?? Infinity) - (b.ordnung ?? Infinity) ||
      a.name.localeCompare(b.name, "de"),
  );
}

/** Termin einer Einmalig-Zeile wie in sortLong: Deadline, bei verschobenen Evergreen-Kopien der Zieltag. */
const longDue = (t: Task) => t.deadline || (t.spontan && t.dueDate) || null;

/** Zähler im Abends-Kopf: Anzahl, Minuten nur wenn es welche gibt. */
export function eveningText(tasks: Task[]): string {
  const minutes = tasks.reduce((s, t) => s + (t.duration ?? 0), 0);
  return minutes ? `${tasks.length} · ${minutes} min` : String(tasks.length);
}

/** Einmalig mit Termin (Deadline oder Zieltag), sonst steht es unter „Ohne Datum“. */
export const hasDue = (t: Task) => !!longDue(t);

/** Einmalig „Diese Woche“: von Hand dorthin gezogen oder Termin in den nächsten 7 Tagen (auch überfällig). */
export function isThisWeek(t: Task, now: number = Date.now()): boolean {
  const due = longDue(t);
  return !!t.woche || (!!due && daysUntil(due, now) <= 7);
}

/** Abend-To-dos warten bis zur eingestellten Uhrzeit (Standard 18 Uhr), auch ASAP. Ab 2 Uhr ist neuer Tag. */
export function waitsForEvening(t: Task, now: Date = new Date(), from = "18:00"): boolean {
  const [h, m] = from.split(":").map(Number);
  const mins = now.getHours() * 60 + now.getMinutes();
  return t.tageszeit === "abends" && mins >= 120 && mins < h * 60 + m;
}

/** Nacht-Modus von 2 bis 5 Uhr: Minuten bis zum Ende, sonst 0. Der neue Tag läuft schon, seine Liste kommt aber erst mit dem Nachtlauf um 3 Uhr. */
export function nachtRest(now: Date = new Date()): number {
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins >= 120 && mins < 300 ? 300 - mins : 0;
}

/** „2 Stunden und 19 Minuten“, Teile mit 0 fallen weg. */
export function dauerText(minuten: number): string {
  const teil = (n: number, wort: string) => (n ? [`${n} ${wort}${n === 1 ? "" : "n"}`] : []);
  return [...teil(Math.floor(minuten / 60), "Stunde"), ...teil(minuten % 60, "Minute")].join(" und ");
}

export const isWork = (t: { kontext?: string }) => (t.kontext ?? "privat") === "arbeit";

/** Rechte Spalte einer Zeile in Heute: Deadline, Überfälligkeit, Dauer. */
export interface Meta {
  text: string;
  kind: "chip" | "chip-hot" | "chip-late" | "overdue" | "muted";
}

/** Deadline-Chip: überfällig, bald (bis 2 Tage) oder normal. */
export const deadlineKind = (days: number): Meta["kind"] => (days < 0 ? "chip-late" : days <= 2 ? "chip-hot" : "chip");

export function todayMeta(t: Task, now: number = Date.now(), long = false): Meta[] {
  const meta: Meta[] = [];
  if (t.deadline) {
    const days = daysUntil(t.deadline, now);
    meta.push({ text: shortDays(days), kind: deadlineKind(days) });
  } else if (long && t.spontan && t.dueDate) {
    // Verschobene Evergreen-Kopie: wann sie wieder auf Heute kommt
    meta.push({ text: shortDays(daysUntil(t.dueDate, now)), kind: "chip" });
  } else if (!long && t.dueDate && daysUntil(t.dueDate, now) < 0) {
    meta.push({ text: spanText(daysUntil(t.dueDate, now)), kind: "overdue" });
  }
  if (!long && !isWork(t) && t.duration) meta.push({ text: `${t.duration}m`, kind: "muted" });
  return meta;
}

export function subProgress(subs: Subtask[] = []): { done: number; total: number; pct: number } {
  const done = subs.filter((s) => s.done).length;
  return { done, total: subs.length, pct: subs.length ? Math.round((100 * done) / subs.length) : 0 };
}

export const hasDetail = (t: Task) => (t.subtasks?.length ?? 0) > 0 || !!t.notiz;

/** Nachfrage vor dem Abhaken, wenn noch Unteraufgaben offen sind. Null = keine Nachfrage nötig. */
export function openStepsQuestion(t: Task): string | null {
  const open = (t.subtasks ?? []).filter((s) => !s.done);
  if (!open.length) return null;
  const what = open.length === 1 ? `1 Schritt offen (${open[0].name})` : `${open.length} Schritte offen`;
  return `${what}. Trotzdem fertig?`;
}

/** Tage bis zum nächsten Mal, wenn die Serie heute abgehakt wird. Rechnet wie next_due im Backend, null ohne Rhythmus. */
export function pauseTage(t: Task, now: number = Date.now()): number | null {
  const r = String(t.rhythm ?? "").toLowerCase();
  if (/^\d+$/.test(r)) return Number(r) || null;
  const heute = startOfToday(now);
  const faellig = t.dueDate ? parseIso(t.dueDate) : heute;
  const basis = faellig > heute ? faellig : heute;
  const tage = (d: Date) => daysUntil(isoDate(d), now);
  const wochentag = ["so", "mo", "di", "mi", "do", "fr", "sa"].indexOf(r);
  if (wochentag >= 0) return tage(addDays(basis, (wochentag - basis.getDay() + 7) % 7 || 7));
  const tag = r === "eom" ? 31 : Number.parseInt(r, 10);
  if (!tag) return null;
  const imMonat = (plus: number) => {
    const letzter = new Date(basis.getFullYear(), basis.getMonth() + plus + 1, 0);
    return letzter.getDate() < tag ? letzter : new Date(letzter.getFullYear(), letzter.getMonth(), tag);
  };
  return tage(imMonat(0) > basis ? imMonat(0) : imMonat(1));
}

/** Name ohne Tageszeit: „Geschirrspüler morgens“ und „Geschirrspüler abends“ gehören zusammen. */
const paarName = (name: string) => name.toLowerCase().replace(/\b(am|morgens?|abends?)\b|[^\p{L}\d]/gu, "");

/** Meldung nach dem Abhaken: 7 „Tage frei“, 1 „Monat frei“. Unter zwei Wochen immer in Tagen. Zweimal am Tag: frei bis Abend oder morgen. */
export function frei(t: Task, now: number = Date.now(), offen: Task[] = [], erledigt: DoneItem[] = []): { zahl: number | null; text: string } {
  const tage = pauseTage(t, now);
  const paar = (o: { id: string; name: string }) => String(o.id) !== String(t.id) && paarName(o.name) === paarName(t.name);
  const andere = offen.filter(paar);
  if (tage === 1 && t.tageszeit !== "abends" && andere.some((o) => o.tageszeit === "abends")) return { zahl: null, text: "Frei bis heute Abend" };
  if (tage === 1 && (andere.length > 0 || erledigt.some(paar))) return { zahl: null, text: "Frei bis morgen" };
  // Pflanzen (Planta) und Kopien von Evergreens kommen wieder, nur echte Einmalige nicht
  if (!tage) return { zahl: null, text: !t.spontan && (t.longTerm || hasDue(t)) ? "Für immer weg" : "Geschafft" };
  const span = tage < 14 ? `${tage}d` : spanText(tage);
  const zahl = Number.parseInt(span, 10);
  const [eins, viele] = { d: ["Tag", "Tage"], w: ["Woche", "Wochen"], m: ["Monat", "Monate"], y: ["Jahr", "Jahre"] }[span.slice(-1)] as [string, string];
  return { zahl, text: `${zahl === 1 ? eins : viele} frei` };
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

/** „a:“, „Arbeit:“ oder „Arbeit “ vorn macht eine Arbeitsaufgabe daraus. */
export function splitKontext(text: string): { kontext: "privat" | "arbeit"; text: string } {
  const lower = text.toLowerCase();
  if (lower.startsWith("a:")) return { kontext: "arbeit", text: text.slice(2).trim() };
  if (lower.startsWith("arbeit") && (text.length === 6 || !/[\p{L}\p{N}]/u.test(text[6]))) {
    return { kontext: "arbeit", text: text.slice(6).replace(/^[\s:,.-]+/, "").trim() };
  }
  return { kontext: "privat", text };
}

/** Schnelleingabe für Einmalig: mehrere mit Komma, je mit Kontext und optionaler Deadline. */
export function parseQuick(input: string, now: number = Date.now()): { name: string; kontext: "privat" | "arbeit"; deadline: string | null }[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((raw) => {
      const { kontext, text } = splitKontext(raw);
      return { kontext, ...parseDeadline(text, now) };
    })
    .filter((e) => e.name);
}

/** Ordnung zwischen den Nachbarn an der neuen Stelle. */
export function neighborOrdnung(prev: number | null | undefined, next: number | null | undefined): number {
  if (prev == null && next == null) return 1000;
  if (prev == null) return (next as number) - 1000;
  if (next == null) return prev + 1000;
  return (prev + next) / 2;
}

/** Evergreens alphabetisch, mit Markierung, ob schon eine Kopie auf Heute steht. */
export function evergreenChips(evergreens: Task[], today: Task[]): { task: Task; used: boolean }[] {
  const names = new Set(today.map((t) => t.name.trim().toLowerCase()));
  return [...evergreens]
    .sort((a, b) => a.name.localeCompare(b.name, "de"))
    .map((task) => ({ task, used: names.has(task.name.trim().toLowerCase()) }));
}

export type MenuAction = "yesterday" | "not-today" | "tomorrow" | "next-week" | "details" | "to-today" | "deadline" | "delete" | "edit" | "ev-today" | "inaktiv" | "aktiv";

/** Woher eine Zeile stammt: Heute, Einmalig, Alle, die inaktiven Serien oder die Evergreens in Alle. */
export type MenuKind = "today" | "long" | "all" | "inaktiv" | "evergreen";

/** Menüeinträge je nach Liste. In Alle bietet das Menü „Nicht heute“ an, solange die Aufgabe auf heute steht, „Inaktiv schalten“ nur bei Serien. */
export function menuItems(kind: MenuKind, onToday = false, serie = false): [MenuAction, string, string][] {
  switch (kind) {
    case "evergreen":
      return [
        ["ev-today", "Heute", "bi-sun"],
        ["edit", "Bearbeiten", "bi-pencil"],
        ["delete", "Löschen", "bi-trash"],
      ];
    case "long":
      return [
        ["to-today", "Heute", "bi-sun"],
        ["deadline", "Deadline", "bi-calendar-event"],
        ["details", "Details", "bi-journal-text"],
        ["delete", "Löschen", "bi-trash"],
      ];
    case "all":
      return [
        onToday ? ["not-today", "Nicht heute", "bi-x-lg"] : ["to-today", "Auf heute", "bi-sun"],
        ["edit", "Bearbeiten", "bi-pencil"],
        ["tomorrow", "Morgen", "bi-arrow-right"],
        ["next-week", "Nächste Woche", "bi-calendar-week"],
        ...(serie ? ([["inaktiv", "Inaktiv schalten", "bi-pause-circle"]] as [MenuAction, string, string][]) : []),
        ["delete", "Löschen", "bi-trash"],
      ];
    case "inaktiv":
      return [
        ["aktiv", "Einschalten", "bi-play-circle"],
        ["edit", "Bearbeiten", "bi-pencil"],
        ["delete", "Löschen", "bi-trash"],
      ];
    default:
      return [
        ["not-today", "Nicht heute", "bi-x-lg"],
        ["tomorrow", "Morgen", "bi-arrow-right"],
        ["next-week", "Nächste Woche", "bi-calendar-week"],
        ["yesterday", "Am Vortag erledigt", "bi-calendar-check"],
        ["details", "Details", "bi-journal-text"],
      ];
  }
}

/** Eine Zeile pro Unteraufgabe, unveränderte Zeilen behalten ihr Häkchen. */
export function linesToSubtasks(text: string, old: Subtask[] = [], newId: () => string = randomId): Subtask[] {
  const byName = new Map(old.map((s) => [s.name, s]));
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((name) => byName.get(name) ?? { id: newId(), name, done: false });
}

function randomId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Nächster Schritt eines Aufbruch-Plans für heute, für die Leiste oben. */
export type { AufbruchPlan, AufbruchStep } from "./types";

export function aufbruchNext(plan: AufbruchPlan | null | undefined, todayIso: string, nowMinutes: number): { next: AufbruchStep; after?: AufbruchStep } | null {
  if (!plan || plan.date !== todayIso) return null;
  const chain = [...plan.steps, { name: "Ankunft", start: plan.arrival }];
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };
  const idx = chain.findIndex((s) => toMin(s.start) >= nowMinutes);
  if (idx < 0) return null;
  return { next: chain[idx], after: chain[idx + 1] };
}

/** „2 dazu · 25 min“ im Hinweis, wenn Ersatz-Aufgaben dazugenommen wurden. */
export function altsText(count: number, minutes: number): string {
  if (!count) return "Keine dazugenommen";
  return `${count} dazu${minutes ? ` · ${minutes} min` : ""}`;
}
