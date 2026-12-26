/** Glücksmomente ohne React: Zeilen für Heute, Wochen als Sternbilder, Texte. Was offen ist, rechnet die API (gluecksmomente.py). */

import { addDays, isoDate, parseIso } from "./dates";
import type { DoneItem, Task } from "./types";

/** stufe: 0 = Tag, 1 = Woche, 2 = Monat, 3 = Jahr. Leerer Text = „Heute nicht“. */
export type Moment = { datum: string; text: string; stufe: number };
export type Wahl = { stufe: 1 | 2 | 3; kandidaten: string[] };
export type Glueck = { heute: string; start: string; momente: Moment[]; offen: boolean; wahl: Wahl | null };

/** Farbtöne der Sterne, Gold bleibt den gewählten vorbehalten. */
export const FARBEN = [20, 190, 215, 255, 290, 325, 345];

export function hash(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  h = Math.imul(h ^ (h >>> 13), 1540483477);
  return (h ^ (h >>> 15)) >>> 0;
}

export const GLUECK_TAG = "glueck-tag";
export const WAHL_NAMEN = { 1: "Glücksmoment der Woche", 2: "Glücksmoment des Monats", 3: "Glücksmoment des Jahres" };

/** To-dos für Heute: der Eintrag wartet wie andere Abend-To-dos, eine fällige Wahl steht sofort da. */
export function glueckTasks(g: Glueck | null): Task[] {
  if (!g) return [];
  const tasks: Task[] = [];
  if (g.wahl) tasks.push({ id: `glueck-wahl-${g.wahl.stufe}-${g.wahl.kandidaten[0]}`, name: WAHL_NAMEN[g.wahl.stufe] });
  if (g.offen) tasks.push({ id: GLUECK_TAG, name: "Glücksmoment", tageszeit: "abends" });
  return tasks;
}

/** Der heutige Eintrag in der Erledigt-Liste. */
export function glueckDone(g: Glueck | null): DoneItem[] {
  const m = g?.momente.find((x) => x.datum === g.heute);
  return m ? [{ id: GLUECK_TAG, name: m.text ? `Glücksmoment: ${m.text}` : "Glücksmoment" }] : [];
}

/** Sonntag der Woche: danach richtet sich, zu welchem Monat und Jahr ein Moment zählt. */
export function sunday(iso: string): string {
  const d = parseIso(iso);
  return isoDate(addDays(d, (7 - d.getDay()) % 7));
}

/** Die Tage der laufenden Woche bis heute, frühestens ab dem Start. */
export function weekDays(g: Glueck): { datum: string; moment?: Moment }[] {
  const monday = addDays(parseIso(sunday(g.heute)), -6);
  return Array.from({ length: 7 }, (_, i) => isoDate(addDays(monday, i)))
    .filter((d) => d >= g.start && d <= g.heute)
    .map((datum) => ({ datum, moment: g.momente.find((m) => m.datum === datum) }));
}

/** Eine Woche ist ein Sternbild, jeder Moment mit Text ein Stern. */
export type Woche = { sonntag: string; momente: Moment[] };

/** Alle Wochen mit Momenten, älteste zuerst, die laufende immer dabei. */
export function wochen(g: Glueck): Woche[] {
  const map = new Map<string, Moment[]>([[sunday(g.heute), []]]);
  for (const m of g.momente) {
    if (m.text) map.set(sunday(m.datum), [...(map.get(sunday(m.datum)) ?? []), m]);
  }
  return [...map].map(([sonntag, momente]) => ({ sonntag, momente })).sort((a, b) => a.sonntag.localeCompare(b.sonntag));
}

/** Platz im Sternbild (0 = Montag), Farbton und Größe: die Farbe kommt aus den Worten. */
export function stern(m: Moment): { tag: number; ton: number; groesse: number } {
  const groesse = hash(m.text);
  return { tag: (parseIso(m.datum).getDay() + 6) % 7, ton: FARBEN[groesse % FARBEN.length], groesse };
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("de-DE", options);
  return (iso: string) => f.format(parseIso(iso));
};
export const weekday = format({ weekday: "long" });
export const weekdayShort = format({ weekday: "short" });
export const monthName = format({ month: "long" });
const dayMonth = format({ day: "numeric", month: "short" });

/** Beschriftung vor einem Kandidaten: Wochentag, Datum oder Monat. */
export const kandidatLabel = (stufe: number, datum: string) => (stufe === 1 ? weekdayShort(datum) : stufe === 2 ? dayMonth(datum) : monthName(sunday(datum)));

/** „28. Dez. bis 3. Jan.“ zum Sonntag der Woche. */
export const wochenTitel = (so: string) => `${dayMonth(isoDate(addDays(parseIso(so), -6)))} bis ${dayMonth(so)}`;

/** Worum es bei der Wahl geht: „28. Dez. bis 3. Jan.“, „Januar 2027“, „2027“. */
export function wahlTitel(w: Wahl): string {
  const so = sunday(w.kandidaten[0]);
  if (w.stufe === 1) return wochenTitel(so);
  return w.stufe === 2 ? `${monthName(so)} ${so.slice(0, 4)}` : so.slice(0, 4);
}
