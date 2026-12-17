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

/** Jede Lesung als eigenes Buch fürs Regal und den Rückblick, alle mit der einen Bewertung des Buchs; n = wievielte Lesung.
 * Liest man ein Buch zweimal im selben Jahr, zählt dort nur die letzte Lesung. */
export function readings(books: Book[]): Book[] {
  return books.flatMap((b) => {
    const all = [...(b.reads ?? []), ...(b.status === "gelesen" ? [{ ...b, crown: !!b.crown }] : [])];
    return all
      .map((r, i) => ({ ...b, ...r, status: "gelesen" as const, n: i + 1 }))
      .filter((r, i, list) => !list.slice(i + 1).some((x) => x.year === r.year));
  });
}

/** „erscheint 12. März 2027“, „erschienen 2024“ oder leer. Google liefert Jahr, Jahr-Monat oder Datum. */
export function publishedText(published: string | null | undefined, now: number = Date.now()): string {
  if (!published) return "";
  const today = new Date(now).toISOString().slice(0, 10);
  if (published.length === 10 && published > today) return `erscheint ${fmtDate(published, true, now)}`;
  if (published.slice(0, 4) > today.slice(0, 4)) return `erscheint ${published.slice(0, 4)}`;
  return `erschienen ${published.slice(0, 4)}`;
}

/** Stunden vom Start bis zum Ende, beim Nachtrag aus den Tagen. Unter 1 Stunde oder ganz ohne Dauer null. */
export function readHours(b: Book): number | null {
  if (!b.started || !b.finished) return b.days ? b.days * 24 : null;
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

/** Seiten im Jahr: Summe der gelesenen Bücher (ohne abgebrochene) und dickstes/dünnstes, ab 2 Büchern mit Seitenzahl. */
export function pageStats(books: Book[]): { total: number; books: Book[]; thickest: Book[]; thinnest: Book[] } | null {
  const known = books.filter((b) => (b.rating ?? 0) > 0 && b.pages).sort((a, b) => (b.pages as number) - (a.pages as number));
  if (known.length < 2) return null;
  const max = known[0].pages;
  const min = known[known.length - 1].pages;
  return { total: known.reduce((s, b) => s + (b.pages as number), 0), books: known, thickest: known.filter((b) => b.pages === max), thinnest: known.filter((b) => b.pages === min) };
}

/** Höhe des Stapels in cm: je Seite 0,07 mm Papier, je Buch 3 mm Einband. */
export function stackCm(pages: number, books: number): number {
  return Math.max(1, Math.round(pages * 0.007 + books * 0.3));
}

/** Stapelhöhe in cm aus gelesenen Büchern (ohne abgebrochene), 0 ohne Seitenzahlen. */
export function stackOf(books: Pick<Book, "rating" | "pages">[]): number {
  const known = books.filter((b) => (b.rating ?? 0) > 0 && b.pages);
  return known.length ? stackCm(known.reduce((s, b) => s + (b.pages as number), 0), known.length) : 0;
}

export function heightText(cm: number): string {
  return cm < 100 ? `${cm} cm` : `${(cm / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 })} m`;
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

const DAY = 864e5;
const midnight = (t: number | string) => {
  const d = typeof t === "string" ? new Date(`${t.slice(0, 10)}T00:00`) : new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** „seit heute“, „seit gestern“, „seit 7 Tagen“ ab dem Tag, an dem du angefangen hast. */
export function sinceText(started: string | null | undefined, now: number = Date.now()): string {
  if (!started) return "";
  const d = Math.round((midnight(now) - midnight(started)) / DAY);
  if (d <= 0) return "seit heute";
  return d === 1 ? "seit gestern" : `seit ${d} Tagen`;
}

/** Countdown bis zum Erscheinen, nur mit genauem Datum in der Zukunft: „morgen“, „noch 12 Tage“, „in 3 Monaten“. */
export function countdown(published: string | null | undefined, now: number = Date.now()): string {
  if (!published || published.length !== 10) return "";
  const d = Math.round((midnight(published) - midnight(now)) / DAY);
  if (d <= 0) return "";
  if (d === 1) return "morgen";
  if (d <= 60) return `noch ${d} Tage`;
  return `in ${Math.round(d / 30)} Monaten`;
}

export interface Bar {
  book: Book;
  /** Anteil am Jahr, 0 bis 1 */
  from: number;
  to: number;
}

/** Zeitleiste fürs Lesejahr: nur Bücher mit echtem Start und Ende. Unter 3 solchen Büchern null (alte Jahre haben keine Daten). */
export function timeline(books: Book[], year: number): { bars: Bar[]; pauseWeeks: number } | null {
  const start = new Date(year, 0, 1).getTime();
  const span = new Date(year + 1, 0, 1).getTime() - start;
  const at = (s: string) => new Date(s.length === 10 ? `${s}T00:00` : s).getTime();
  const pos = (s: string) => Math.min(1, Math.max(0, (at(s) - start) / span));
  const bars = books
    .filter((b) => b.year === year && b.started && b.finished && readHours(b) != null)
    .map((b) => ({ book: b, from: pos(b.started as string), to: pos(b.finished as string) }))
    .sort((a, b) => a.from - b.from);
  if (bars.length < 3) return null;
  // Längste Zeit ohne offenes Buch, in ganzen Wochen
  let end = bars[0].to;
  let gap = 0;
  for (const b of bars.slice(1)) {
    gap = Math.max(gap, b.from - end);
    end = Math.max(end, b.to);
  }
  return { bars, pauseWeeks: Math.floor((gap * span) / (7 * DAY)) };
}

export interface Shared {
  title: string;
  cover?: string | null;
  mine: number;
  theirs: number;
  /** Sachbuch bei mir: Gehirne statt Herzen */
  sachbuch?: boolean;
}

const same = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export interface Rated {
  name: string;
  rating: number;
  sachbuch?: boolean;
}

// Gleiches Buch in anderer Ausgabe: Untertitel zählt nicht
const base = (t: string) => same(t.split(/[:(\u2013]/)[0]);

type Ident = { title: string; author?: string | null; id?: string; googleId?: string };
const surnames = (a?: string | null) => (a ?? "").split(",").map((n) => same(n.trim().split(/\s+/).pop() ?? "")).filter(Boolean);

/** Gleiches Buch: gleiche Google-ID, sonst gleicher Titel (ohne Untertitel) und ein gemeinsamer Autoren-Nachname. Fehlt ein Autor, reicht der Titel. */
export function sameBook(a: Ident, b: Ident): boolean {
  const ia = a.id ?? a.googleId, ib = b.id ?? b.googleId;
  if (ia && ia === ib) return true;
  if (base(a.title) !== base(b.title)) return false;
  const sa = surnames(a.author), sb = surnames(b.author);
  return !sa.length || !sb.length || sa.some((n) => sb.includes(n));
}

/** Wer das Buch gelesen hat und wie bewertet (egal welche Ausgabe, siehe sameBook). Ohne Bewertung: nicht dabei. */
export function ratedBy(people: { name: string; rated?: (Ident & { rating?: number | null; sachbuch?: boolean })[] }[], book: Ident): Rated[] {
  return people.flatMap((p) => {
    const r = (p.rated ?? []).find((x) => x.rating != null && sameBook(x, book));
    return r ? [{ name: p.name, rating: r.rating as number, sachbuch: r.sachbuch }] : [];
  });
}

/** Bücher, die ihr beide im Jahr gelesen habt (gleicher Titel), und das mit den verschiedensten Herzen (ab 2 Unterschied). */
export function bothRead(mine: Book[], theirs: { title: string; rating?: number | null }[]): { both: Shared[]; apart: Shared | null } {
  const both = mine.flatMap((m) => {
    const t = theirs.find((x) => same(x.title) === same(m.title));
    return t && m.rating != null && t.rating != null ? [{ title: m.title, cover: m.cover, mine: m.rating, theirs: t.rating, sachbuch: m.sachbuch }] : [];
  });
  const apart = [...both].sort((a, b) => Math.abs(b.mine - b.theirs) - Math.abs(a.mine - a.theirs))[0];
  return { both, apart: apart && Math.abs(apart.mine - apart.theirs) >= 2 ? apart : null };
}

/** Cover fürs Teilen-Bild: Highlights zuerst, dann nach Herzen, höchstens 5. */
export function shareFan(books: Book[]): Book[] {
  return books
    .filter((b) => (b.rating ?? 0) > 0)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    .slice(0, 5);
}

const liked = (books: Book[]) => books.filter((b) => (b.rating ?? 0) > 0);

/** Gruppen nach Schlüssel, größte zuerst. */
function groups(books: Book[], by: (b: Book) => string): { key: string; books: Book[] }[] {
  const map = new Map<string, Book[]>();
  for (const b of books) map.set(by(b), [...(map.get(by(b)) ?? []), b]);
  return [...map].map(([key, list]) => ({ key, books: list })).sort((a, b) => b.books.length - a.books.length);
}

/** Häufigstes Genre der gelesenen Bücher. Erst ab 3 Büchern mit Genre und 2 im selben. */
export function topGenre(books: Book[]): { genre: string; books: Book[] } | null {
  const withGenre = liked(books).filter((b) => b.genre);
  if (withGenre.length < 3) return null;
  const top = groups(withGenre, (b) => b.genre as string)[0];
  return top.books.length >= 2 ? { genre: top.key, books: top.books } : null;
}

/** Autor:in mit den meisten gelesenen Büchern (mindestens 2), bei Gleichstand mehr Herzen. */
export function authorOfYear(books: Book[]): { author: string; books: Book[] } | null {
  const hearts = (list: Book[]) => list.reduce((n, b) => n + (b.rating ?? 0), 0);
  const top = groups(liked(books).filter((b) => b.author), (b) => b.author).sort((a, b) => b.books.length - a.books.length || hearts(b.books) - hearts(a.books))[0];
  return top && top.books.length >= 2 ? { author: top.key, books: top.books } : null;
}

/** Erstes Erscheinungsjahr: Open Library kennt die Erstausgabe, Google oft nur die gelesene Neuauflage. Das frühere zählt. */
export function firstYear(b: Book): number {
  const years = [b.firstYear, Number(b.published?.slice(0, 4))].filter((y): y is number => !!y);
  return years.length ? Math.min(...years) : 0;
}

/** Ältestes und neuestes Buch nach Erscheinungsjahr und der Schnitt. Erst ab 3 Büchern mit Jahr. */
export function timeTravel(books: Book[]): { oldest: Book; newest: Book; avg: number } | null {
  const year = firstYear;
  const dated = liked(books)
    .filter((b) => year(b) > 0)
    .sort((a, b) => year(a) - year(b));
  if (dated.length < 3) return null;
  return { oldest: dated[0], newest: dated[dated.length - 1], avg: Math.round(dated.reduce((n, b) => n + year(b), 0) / dated.length) };
}

export const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

/** Monat mit den meisten fertigen Büchern. Braucht echte Enddaten: ab 3 solchen Büchern und 2 im besten Monat. */
export function bestMonth(books: Book[]): { month: string; books: Book[] } | null {
  const done = liked(books).filter((b) => b.finished && b.finished.length > 10);
  if (done.length < 3) return null;
  const top = groups(done, (b) => (b.finished as string).slice(5, 7))[0];
  return top.books.length >= 2 ? { month: MONTHS[Number(top.key) - 1], books: top.books } : null;
}

/** Wahl fürs Buch des Jahres: Lieblinge, ohne Lieblinge die mit zwei Herzen. Bei nur einem Kandidaten gibt es nichts zu wählen. */
export function crownChoices(books: Book[]): Book[] {
  const three = books.filter((b) => b.rating === 3);
  return three.length ? three : books.filter((b) => b.rating === 2);
}

/** Buch des Jahres: gekrönt, sonst der einzige Kandidat. */
export function yearKing(books: Book[]): Book | undefined {
  const choices = crownChoices(books);
  return books.find((b) => b.crown) ?? (choices.length === 1 ? choices[0] : undefined);
}
