/** Fachlogik für Bücher ohne React. */

import { fmtDate } from "./media";
import type { Book } from "./types";

export const SHELVES: { name: string; rating: number }[] = [
  { name: "Lieblinge", rating: 3 },
  { name: "Gut", rating: 2 },
  { name: "Okay", rating: 1 },
  { name: "Abgebrochen", rating: 0 },
];

/** Gelesenes je Herzen-Stufe, zuletzt Gelesenes zuerst. Leere Regale fallen weg. */
export function shelves(books: Book[]): { name: string; rating: number; books: Book[] }[] {
  const read = books.filter((b) => b.status === "gelesen").sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  return SHELVES.map((s) => ({ ...s, books: read.filter((b) => b.rating === s.rating) })).filter((s) => s.books.length);
}

/** „erscheint 12. März 2027“, „erschienen 2024“ oder leer. Google liefert Jahr, Jahr-Monat oder Datum. */
export function publishedText(published: string | null | undefined, now: number = Date.now()): string {
  if (!published) return "";
  const today = new Date(now).toISOString().slice(0, 10);
  if (published.length === 10 && published > today) return `erscheint ${fmtDate(published, true, now)}`;
  if (published.slice(0, 4) > today.slice(0, 4)) return `erscheint ${published.slice(0, 4)}`;
  return `erschienen ${published.slice(0, 4)}`;
}

/** Stunden vom Start bis zum Ende. Unter 1 Stunde oder ohne Start/Ende null: dann war es ein Nachtrag. */
export function readHours(b: Book): number | null {
  if (!b.started || !b.finished) return null;
  // Alte Starts sind nur ein Tag: dann ab 0 Uhr
  const at = (s: string) => new Date(s.length === 10 ? `${s}T00:00` : s).getTime();
  const h = (at(b.finished) - at(b.started)) / 36e5;
  return h >= 1 ? h : null;
}

/** Unter 24 Stunden „5 Std.“, sonst gerundete Tage. */
export function durationText(h: number): string {
  if (h < 24) return `${Math.round(h)} Std.`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "Tag" : "Tage"}`;
}

/** Längste und kürzeste Lektüre der gelesenen Bücher (ohne abgebrochene), Gleichstand nach angezeigter Dauer. Unter 2 Büchern mit Dauer leer. */
export function extremes(books: Book[]): { longest: Book[]; shortest: Book[]; long: string; short: string } | null {
  const timed = books.filter((b) => (b.rating ?? 0) > 0 && readHours(b) != null).sort((a, b) => (readHours(b) as number) - (readHours(a) as number));
  if (timed.length < 2) return null;
  const text = (b: Book) => durationText(readHours(b) as number);
  const long = text(timed[0]);
  const short = text(timed[timed.length - 1]);
  return { longest: timed.filter((b) => text(b) === long), shortest: timed.filter((b) => text(b) === short), long, short };
}

export interface BookYear {
  year: number;
  read: number;
  aborted: number;
  highlights: Book[];
  books: Book[];
}

/** Jahresrückblick je Lesejahr, neuestes zuerst: gelesen (1–3 Herzen), abgebrochen, Highlights (3 Herzen). */
export function yearReview(books: Book[]): BookYear[] {
  const done = books.filter((b) => b.status === "gelesen" && b.year && b.rating != null);
  const years = [...new Set(done.map((b) => b.year as number))].sort((a, b) => b - a);
  return years.map((year) => {
    const inYear = done.filter((b) => b.year === year);
    return {
      year,
      read: inYear.filter((b) => (b.rating ?? 0) > 0).length,
      aborted: inYear.filter((b) => b.rating === 0).length,
      highlights: inYear.filter((b) => b.rating === 3),
      books: inYear,
    };
  });
}

/** Im Januar das Vorjahr, sonst null: dann zeigt die Startseite den Rückblick. */
export function reviewYear(now: number = Date.now()): number | null {
  const d = new Date(now);
  return d.getMonth() === 0 ? d.getFullYear() - 1 : null;
}

/** Prompt für Claude: nächstes Buch finden aus Skala und allen Büchern (Titel – Autor – Lesejahr – Wertung). */
export function recommendPrompt(books: Book[]): string {
  const rating = (b: Book) => (b.rating === 0 ? "abgebrochen" : `${b.rating} ${b.rating === 1 ? "Herz" : "Herzen"}`);
  const line = (b: Book, what: string) => `- ${b.title} – ${b.author || "?"} – ${what}`;
  const read = books.filter((b) => b.status === "gelesen").sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || (b.rating ?? 0) - (a.rating ?? 0));
  const reading = books.filter((b) => b.status === "lese");
  const wish = books.filter((b) => b.status === "merk");
  return [
    "Hilf mir, mein nächstes Buch zu finden. Ich lese nur auf Deutsch, schlag also Bücher vor, die es auf Deutsch gibt, mit deutschem Titel.",
    "Schau dir an, was mir gefallen hat und was nicht, erkläre kurz die Muster, die du siehst, und schlag mir 5 Bücher vor, jeweils mit einem Satz, warum sie zu mir passen. Keine Bücher, die unten schon stehen.",
    "",
    "Skala: 3 Herzen = Liebling, 2 Herzen = gut, 1 Herz = okay, abgebrochen = nicht zu Ende gelesen, hat mir nicht gefallen.",
    "",
    "Gelesen (Titel – Autor – Lesejahr – Wertung):",
    ...read.map((b) => line(b, `${b.year ?? "?"} – ${rating(b)}`)),
    ...(reading.length ? ["", "Lese ich gerade:", ...reading.map((b) => line(b, "läuft"))] : []),
    ...(wish.length ? ["", "Steht schon auf meiner Merkliste:", ...wish.map((b) => line(b, "gemerkt"))] : []),
  ].join("\n");
}
