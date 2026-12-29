/** Fachlogik der Alle-Ansicht ohne React: Zeileninfos, Formular für Neu/Bearbeiten, Evergreens. */

import { addDays, daysUntil, isoDate, shortDays, startOfToday } from "./dates";
import { deadlineKind, isWork, splitKontext, type Meta } from "./logic";
import type { Kontext, Subtask, Tageszeit, Task } from "./types";
import { userGroups } from "../auth";
import { darf, type Bereich } from "../rechte";
import { FREIZEIT_VIEWS } from "../area";

export type TodoView = "heute" | "alle" | "kino" | "dates" | "retro" | "kinder" | "geschenke" | "aufbruch" | "gluecksmomente" | "tagebuch" | "bauchtagebuch" | "tickets" | "changelog" | "konto" | "einstellungen";

const VIEW_KEYS: TodoView[] = ["alle", "dates", "retro", "kino", "geschenke", "kinder", "aufbruch", "gluecksmomente", "tagebuch", "bauchtagebuch", "tickets", "changelog", "konto", "einstellungen"];

/** Bereich aus rollen.json je Ansicht. Einstellungen (Sicherheit, Abmelden) hat jedes Konto. */
const VIEW_RIGHTS: Record<TodoView, Bereich | null> = { heute: "todo", alle: "todo", kino: "kino", dates: "dates", retro: "retro", kinder: "kinder", geschenke: "geschenke", aufbruch: "aufbruch", gluecksmomente: "todo", tagebuch: "todo", bauchtagebuch: "todo", tickets: "todo", changelog: "todo", konto: null, einstellungen: "kinder" };

export function allowedViews(groups: string[] = userGroups()): TodoView[] {
  return (["heute", ...VIEW_KEYS] as TodoView[]).filter((v) => VIEW_RIGHTS[v] === null || darf(VIEW_RIGHTS[v], groups));
}

/** `#/todo/alle`, `#/freizeit/kino` usw. Sonst zeigt To-Do Heute und Freizeit Date Nights (bzw. die erste erlaubte Ansicht). */
export function todoView(hash: string, groups: string[] = userGroups()): TodoView {
  const [area, key] = hash.replace(/^#\/?/, "").split("/") as [string, TodoView];
  const allowed = allowedViews(groups);
  const view = VIEW_KEYS.includes(key) ? key : area === "freizeit" ? "dates" : area === "kinder" ? "kinder" : "heute";
  return allowed.includes(view) ? view : allowed[0];
}

/** Freizeit-Ansichten, die übrigen in To-Do. Einstellungen ohne To-Do-Recht (Judith) stehen in Freizeit. */
export function viewHash(view: TodoView, groups: string[] = userGroups()): string {
  if (view === "heute") return "#/todo";
  if (view === "kinder") return "#/kinder";
  if (view === "einstellungen") return "#/kinder/einstellungen";
  const freizeit = FREIZEIT_VIEWS.includes(view) || (view === "konto" && !darf("todo", groups));
  return `#/${freizeit ? "freizeit" : "todo"}/${view}`;
}

export const PRIORITIES = [
  { id: 4, label: "Niedrig" },
  { id: 3, label: "Mittel" },
  { id: 2, label: "Hoch" },
  { id: 1, label: "ASAP" },
] as const;

/** Rechte Spalte in Alle: Deadline oder Fälligkeit, Rhythmus, bei Privat Dauer und Priorität. */
export interface AllMeta {
  date: Meta | null;
  rhythm: string | null;
  duration: string | null;
  prio: string | null;
}

export function allMeta(t: Task, now: number = Date.now()): AllMeta {
  // Inaktive Serie: Termin und Priorität zählen gerade nicht
  if (t.inaktiv) {
    const rhythm = /^\d+$/.test(String(t.rhythm)) ? (Number(t.rhythm) === 1 ? "täglich" : `alle ${t.rhythm} Tage`) : String(t.rhythm ?? "");
    return { date: null, rhythm: rhythm || null, duration: !isWork(t) && t.duration ? `${t.duration}m` : null, prio: null };
  }
  let date: Meta | null = null;
  if (t.deadline) {
    const days = daysUntil(t.deadline, now);
    date = { text: shortDays(days), kind: deadlineKind(days) };
  } else if (t.dueDate) {
    const days = daysUntil(t.dueDate, now);
    date = { text: shortDays(days), kind: days < 0 ? "overdue" : "muted" };
  }
  const work = isWork(t);
  return {
    date,
    rhythm: t.rhythm ? String(t.rhythm) : null,
    duration: !work && t.duration ? `${t.duration}m` : null,
    prio: !work && t.priorityLevel?.name ? t.priorityLevel.name.toLowerCase() : null,
  };
}

export type Gruppe = "Überfällig" | "Heute" | "Zukünftig" | "Pausiert";

/** Aktive Serien nach dem Datum, das die Zeile zeigt, wegen Urlaub oder Reise Pausiertes für sich. Ohne Termin zählt als zukünftig, leere Gruppen fallen weg. */
export function dueGroups(tasks: Task[], now: number = Date.now()): { name: Gruppe; tasks: Task[] }[] {
  const groups: Record<Gruppe, Task[]> = { Überfällig: [], Heute: [], Zukünftig: [], Pausiert: [] };
  for (const t of tasks) {
    const date = t.deadline || t.dueDate;
    const days = date ? daysUntil(date, now) : 1;
    groups[t.pausiert ? "Pausiert" : days < 0 ? "Überfällig" : days === 0 ? "Heute" : "Zukünftig"].push(t);
  }
  return (Object.keys(groups) as Gruppe[]).map((name) => ({ name, tasks: groups[name] })).filter((g) => g.tasks.length > 0);
}

/** Neue Fälligkeit nach „Morgen“ oder „Nächste Woche“, damit Alle sie sofort zeigt. */
export function shiftedDue(action: "tomorrow" | "next-week", now: number = Date.now()): string {
  return isoDate(addDays(startOfToday(now), action === "tomorrow" ? 1 : 7));
}

/** Eingaben im Dialog Neu/Bearbeiten, alles als Text wie in den Feldern. */
export interface TaskForm {
  name: string;
  dueDate: string;
  rhythm: string;
  priority: string;
  duration: string;
  subtasks: string;
  notiz: string;
  tageszeit: Tageszeit | null;
  inaktiv?: boolean;
  zuhause?: boolean;
}

export function emptyForm(): TaskForm {
  return { name: "", dueDate: "", rhythm: "", priority: "4", duration: "", subtasks: "", notiz: "", tageszeit: null };
}

export function formOf(t: Task): TaskForm {
  return {
    name: t.name,
    dueDate: t.dueDate ?? "",
    // Die API schickt Zahl-Rhythmen als Zahl (7), das Feld braucht Text
    rhythm: t.rhythm == null ? "" : String(t.rhythm),
    priority: t.priorityLevel?.id ? String(t.priorityLevel.id) : "4",
    duration: t.duration == null ? "" : String(t.duration),
    subtasks: (t.subtasks ?? []).map((s) => s.name).join("\n"),
    notiz: t.notiz ?? "",
    tageszeit: t.tageszeit ?? null,
    inaktiv: t.inaktiv,
    zuhause: t.zuhause,
  };
}

/** Arbeit braucht weder Priorität noch Dauer, Evergreens auch keinen Termin. */
export function formFields(evergreen: boolean, kontext: Kontext): { privateOnly: boolean; schedule: boolean } {
  return { privateOnly: !evergreen && kontext !== "arbeit", schedule: !evergreen };
}

export function formTitle(task: Task | null, kontext: Kontext): string {
  if (task?.evergreen) return "Evergreen bearbeiten";
  if (task) return "Aufgabe bearbeiten";
  return kontext === "arbeit" ? "Neue Arbeitsaufgabe" : "Neue Aufgabe";
}

/** Eigene Prüfung statt der des Browsers: Safari zeigt im Dialog keinen Hinweis und speichert dann einfach nicht. */
export function formProblem(form: TaskForm, { privateOnly, schedule }: { privateOnly: boolean; schedule: boolean }): string | null {
  if (!form.name.trim()) return "Bitte einen Namen eingeben.";
  if (schedule && !form.dueDate) return "Bitte ein Fälligkeitsdatum wählen.";
  if (schedule && !form.rhythm.trim()) return "Bitte einen Rhythmus angeben, 0 heißt einmalig.";
  if (privateOnly && !/^\d+([.,]\d*)?$/.test(form.duration.trim())) return "Bitte die Dauer in Minuten angeben.";
  return null;
}

const toInt = (v: string) => (v.trim() === "" ? null : Number.parseInt(v, 10));

/** Body für PUT /task/{id}, genau wie die bisherige App ihn schickt (Speichern nimmt die Aufgabe von heute). */
export function editBody(form: TaskForm, task: Task, kontext: Kontext, subtasks: Subtask[]): Partial<Task> {
  const base = { name: form.name.trim(), notiz: form.notiz.trim(), subtasks, tageszeit: form.tageszeit };
  if (task.evergreen) return base;
  const work = kontext === "arbeit";
  return {
    ...base,
    priorityLevel: { id: work ? null : toInt(form.priority) },
    duration: work ? null : toInt(form.duration),
    dueDate: form.dueDate,
    rhythm: form.rhythm.trim(),
    today: 0,
    zuhause: !work && !!form.zuhause,
    // Nur beim Umschalten: Einschalten zieht im Backend einen abgelaufenen Termin auf heute
    ...(!!form.inaktiv === !!task.inaktiv ? {} : { inaktiv: form.inaktiv }),
  };
}

/** Body für POST /task (ohne user_id, die setzt die API). */
export function createBody(form: TaskForm, kontext: Kontext, subtasks: Subtask[]): Record<string, unknown> {
  const work = kontext === "arbeit";
  return {
    priority_level_id: work ? null : toInt(form.priority),
    name: form.name.trim(),
    notiz: form.notiz.trim(),
    subtasks,
    tageszeit: form.tageszeit,
    duration: work ? null : toInt(form.duration),
    dueDate: form.dueDate,
    rhythm: form.rhythm.trim(),
    today: 0,
    kontext,
    zuhause: !work && !!form.zuhause,
  };
}

/** Evergreen-Feld: mehrere mit Komma, „a:“ vorn macht eine Arbeitsvorlage; steht Alle auf Arbeit, ist das der Standard. */
export function parseEvergreens(input: string, fallback: Kontext): { name: string; kontext: Kontext }[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((raw) => {
      const { kontext, text } = splitKontext(raw);
      return { name: text, kontext: kontext === "arbeit" ? "arbeit" : fallback };
    })
    .filter((e) => e.name) as { name: string; kontext: Kontext }[];
}
