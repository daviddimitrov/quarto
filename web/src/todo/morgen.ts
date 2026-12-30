/** Morgen planen ohne React: das To-do in Heute, Gruppen zum Dazuholen, Minuten. Den Vorschlag rechnet die API (morgen.py). */

import { addDays, isoDate, parseIso, startOfToday } from "./dates";
import { hasDue, isThisWeek, isWork, sortLong, sortToday } from "./logic";
import type { DoneItem, Task } from "./types";

/** `drin`: IDs der Aufgaben und Evergreens, die morgen kommen. */
export type Plan = { datum: string; geplant: boolean; budget: number; drin: string[]; aufgaben: Task[]; evergreens: Task[] };

/** Google-Termin am Zieltag, ganztägig ohne `von` und `bis`. `wer` steht nur bei Terminen anderer. */
export type Termin = { name: string; wer: string | null; von: string | null; bis: string | null };
export type Termine = { termine: Termin[]; fehler: boolean };

export const PLAN_ID = "morgen-planen";

/** Der gespeicherte Stand gilt nur, solange er wirklich von morgen handelt. */
export function planFor(plan: Plan | null, now: number = Date.now()): Plan | null {
  return plan && plan.datum === isoDate(addDays(startOfToday(now), 1)) ? plan : null;
}

/** Das To-do in Heute, wartet wie andere Abend-To-dos. */
export const planTasks = (plan: Plan | null): Task[] => (plan && !plan.geplant ? [{ id: PLAN_ID, name: "Morgen planen", tageszeit: "abends" }] : []);

export const planDone = (plan: Plan | null): DoneItem[] => (plan?.geplant ? [{ id: PLAN_ID, name: "Morgen geplant" }] : []);

/** Gewähltes in der Reihenfolge von Heute, Evergreens am Ende. */
export function chosen(plan: Plan, drin: string[]): Task[] {
  const has = (t: Task) => drin.includes(String(t.id));
  return [...sortToday(plan.aufgaben.filter(has)), ...plan.evergreens.filter(has)];
}

/** Gewähltes nach Tageszeit, Arbeit für sich. Leere Gruppen fallen weg, ohne Tageszeit heißt tagsüber. */
export function gruppiert(tasks: Task[]): [string, Task[]][] {
  const privat = (zeit: Task["tageszeit"]) => tasks.filter((t) => !isWork(t) && (t.tageszeit ?? null) === zeit);
  const gruppen: [string, Task[]][] = [["Morgens", privat("morgens")], ["Arbeit", tasks.filter(isWork)], ["Tagsüber", privat(null)], ["Abends", privat("abends")]];
  return gruppen.filter(([, liste]) => liste.length > 0);
}

/** Private Minuten wie im Budget, Arbeit hat keine. */
export const minutesOf = (tasks: Task[]) => tasks.reduce((sum, t) => sum + (isWork(t) ? 0 : (t.duration ?? 0)), 0);

/** „noch 5 min Platz“ neben der großen Zahl */
export function platzText(minutes: number, budget: number): string {
  if (minutes > budget) return `${minutes - budget} min drüber`;
  return minutes === budget ? "Zeit ist voll" : `noch ${budget - minutes} min Platz`;
}

/** „09:00“ wird „9:00“ */
export const uhr = (zeit: string) => zeit.replace(/^0/, "");

/** Heutige Termine, die noch laufen oder kommen. Ganztägige bleiben den ganzen Tag, bis 2 Uhr nachts gilt noch der Vortag. */
export function nochOffen(termine: Termin[], now: number): Termin[] {
  const heute = startOfToday(now);
  return termine.filter((t) => {
    if (!t.von || !t.bis) return true;
    const [h, m] = t.bis.split(":").map(Number);
    // Endet er vor seinem Beginn, geht er über Mitternacht
    return new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + (t.bis < t.von ? 1 : 0), h, m).getTime() > now;
  });
}

/** Ein Evergreen steht auch für seine offenen Kopien (heute noch da oder auf morgen verschoben), damit nichts doppelt kommt. */
export const evergreenIds = (plan: Plan, evergreen: Task): string[] => [
  ...plan.aufgaben.filter((t) => t.spontan && t.name === evergreen.name).map((t) => String(t.id)),
  String(evergreen.id),
];

/** Nicht Gewähltes in Gruppen. Jede Aufgabe steht genau in einer, Kopien von Evergreens nur dort. */
export function groups(plan: Plan, drin: string[], now: number = Date.now()): Record<"heute" | "woche" | "ohneDatum" | "irgendwann" | "serien", Task[]> {
  const copies = plan.evergreens.flatMap((e) => evergreenIds(plan, e));
  const rest = plan.aufgaben.filter((t) => !drin.includes(String(t.id)) && !copies.includes(String(t.id)));
  const later = rest.filter((t) => t.today !== 1);
  const once = sortLong(later.filter((t) => t.longTerm || t.spontan));
  return {
    heute: sortToday(rest.filter((t) => t.today === 1)),
    woche: once.filter((t) => isThisWeek(t, now)),
    ohneDatum: once.filter((t) => !isThisWeek(t, now) && !hasDue(t)),
    irgendwann: once.filter((t) => !isThisWeek(t, now) && hasDue(t)),
    serien: later.filter((t) => !t.longTerm && !t.spontan),
  };
}

const dayName = new Intl.DateTimeFormat("de-DE", { weekday: "long" });
export const planDay = (plan: Plan) => dayName.format(parseIso(plan.datum));

export const countText = (n: number) => `${n} To-do${n === 1 ? "" : "s"}`;

/** „4 To-dos · 25 min“ */
export function planText(tasks: Task[]): string {
  const minutes = minutesOf(tasks);
  return `${countText(tasks.length)}${minutes ? ` · ${minutes} min` : ""}`;
}
