/** Glücksmomente ohne React: Zeilen für Heute, Gläser je Monat, Texte. Was offen ist, rechnet die API (gluecksmomente.py). */

import { addDays, isoDate, parseIso } from "./dates";
import type { DoneItem, Task } from "./types";

/** stufe: 0 = Tag, 1 = Woche, 2 = Monat, 3 = Jahr. Leerer Text = „Heute nicht“. */
export type Moment = { datum: string; text: string; stufe: number };
export type Wahl = { stufe: 1 | 2 | 3; kandidaten: string[] };
export type Glueck = { heute: string; start: string; momente: Moment[]; offen: boolean; wahl: Wahl | null };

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

/** Alle echten Momente eines Monats, `month` als „2027-01“. */
export const monthMoments = (g: Glueck, month: string) => g.momente.filter((m) => m.text && sunday(m.datum).startsWith(month));

/** Jahre für das Regal, neuestes oben. Vor dem Start schon das erste. */
export function years(g: Glueck): string[] {
  const days = [g.heute < g.start ? g.start : g.heute, ...g.momente.map((m) => m.datum)];
  return [...new Set(days.map((d) => sunday(d).slice(0, 4)))].sort((a, b) => b.localeCompare(a));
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

/** Worum es bei der Wahl geht: „28. Dez. bis 3. Jan.“, „Januar 2027“, „2027“. */
export function wahlTitel(w: Wahl): string {
  const so = sunday(w.kandidaten[0]);
  if (w.stufe === 1) return `${dayMonth(isoDate(addDays(parseIso(so), -6)))} bis ${dayMonth(so)}`;
  return w.stufe === 2 ? `${monthName(so)} ${so.slice(0, 4)}` : so.slice(0, 4);
}

export type Ball = { x: number; y: number; gold: boolean; pink: boolean };

/** Kugeln liegen in versetzten Reihen vom Boden des Glases (100 × 130) nach oben. */
export function balls(stufen: number[], r: number): Ball[] {
  const spots: { x: number; y: number }[] = [];
  for (let row = 0; spots.length < stufen.length; row++) {
    for (let x = 15 + r + (row % 2) * r * 0.8; x <= 87 - r; x += r * 2) {
      // Feste kleine Unregelmäßigkeit statt Zufall, damit nichts springt
      spots.push({ x: x + Math.sin(spots.length * 7.3) * r * 0.15, y: 119 - r - row * r * 1.75 });
    }
  }
  return stufen.map((s, i) => ({ ...spots[i], gold: s > 0, pink: (i * 5) % 7 < 3 }));
}
