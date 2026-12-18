/** Fachlogik für Kino & TV. Übernommen aus todo/frontend/js/main.js. */

import { daysUntil } from "./dates";
import type { Media, Season } from "./types";

/** „17. Dez.“, mit Jahr, wenn es nicht dieses ist oder gewünscht. */
export function fmtDate(iso: string, withYear = false, now: number = Date.now()): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (withYear || y !== new Date(now).getFullYear()) opts.year = "numeric";
  return new Date(y, m - 1, d).toLocaleDateString("de-DE", opts);
}

/** „Apple TV+ · ab 15. Jan. 2027 · voraussichtlich“ oder „Kino ab 17. Dez.“ */
export function mediaWhere(m: Pick<Media, "providers" | "releaseDate" | "where" | "estimated">, now: number = Date.now()): string {
  const providers = (m.providers ?? []).slice(0, 3).join(", ");
  const date = m.releaseDate ? fmtDate(m.releaseDate, false, now) : null;
  const future = !!m.releaseDate && daysUntil(m.releaseDate, now) > 0;
  let text: string;
  if (m.where === "kino" && !providers) {
    if (!date) text = "Kino, Termin offen";
    else text = future ? `Kino ab ${date}` : `im Kino seit ${date}`;
  } else if (future) {
    text = `${providers ? `${providers} · ` : ""}ab ${date}`;
  } else {
    text = providers || (date ? `erschienen ${date}` : "Termin offen");
  }
  return text + (m.estimated && future ? " · voraussichtlich" : "");
}

export function mediaLabel(m: Pick<Media, "type" | "season">): string {
  if (m.type === "tv" && m.season) return `Staffel ${m.season}`;
  return m.type === "movie" ? "Film" : "Serie";
}

export interface MediaGroup {
  name: string;
  items: Media[];
  collapsible: boolean;
}

/** Jetzt verfügbar, Demnächst, Termin offen. Geschautes steht in den Jahren. Leere Gruppen fallen weg. */
export function mediaGroups(items: Media[], now: number = Date.now()): MediaGroup[] {
  const byDate = (a: Media, b: Media) => (a.releaseDate ?? "9999").localeCompare(b.releaseDate ?? "9999");
  const groups: MediaGroup[] = [
    { name: "Jetzt verfügbar", items: items.filter((m) => m.available).sort(byDate).reverse(), collapsible: false },
    {
      name: "Demnächst",
      items: items.filter((m) => !m.watched && m.releaseDate && daysUntil(m.releaseDate, now) > 0).sort(byDate),
      collapsible: false,
    },
    { name: "Termin offen", items: items.filter((m) => !m.watched && !m.releaseDate), collapsible: false },
  ];
  return groups.filter((g) => g.items.length);
}

/** Geschaut umschalten, wie es der Server danach sieht: Schaujahr dieses Jahr, zurück auf die Liste löscht die Bewertung. */
export function toggledWatched(m: Media, now: number = Date.now()): Media {
  const watched = !m.watched;
  return {
    ...m,
    watched,
    available: !watched && !!m.releaseDate && daysUntil(m.releaseDate, now) <= 0,
    rating: null,
    year: watched ? new Date(now).getFullYear() : null,
    others: [],
  };
}

/** Geschaut, aber noch ohne eigene Herzen. */
export const toRate = (items: Media[]): Media[] => items.filter((m) => m.watched && m.rating == null);

export interface MediaYear {
  year: number;
  movies: number;
  seasons: number;
  aborted: number;
  items: Media[];
}

/** Geschautes je Schaujahr, neuestes zuerst. Abgebrochenes zählt nicht als geschaut. */
export function mediaYears(items: Media[]): MediaYear[] {
  const done = items.filter((m) => m.watched && m.year);
  const years = [...new Set(done.map((m) => m.year as number))].sort((a, b) => b - a);
  return years.map((year) => {
    const inYear = done.filter((m) => m.year === year);
    const seen = inYear.filter((m) => m.rating !== 0);
    return {
      year,
      movies: seen.filter((m) => m.type === "movie").length,
      seasons: seen.filter((m) => m.type === "tv").length,
      aborted: inYear.length - seen.length,
      items: inYear,
    };
  });
}

/** Regal nach Herzen, dazu „Noch ohne Herzen“. Leere Regale fallen weg. */
export function mediaShelves(items: Media[]): { name: string; rating: number | null; items: Media[] }[] {
  const shelves: { name: string; rating: number | null }[] = [
    { name: "Lieblinge", rating: 3 },
    { name: "Gut", rating: 2 },
    { name: "Okay", rating: 1 },
    { name: "Abgebrochen", rating: 0 },
    { name: "Noch ohne Herzen", rating: null },
  ];
  return shelves.map((s) => ({ ...s, items: items.filter((m) => (m.rating ?? null) === s.rating) })).filter((s) => s.items.length);
}

/** Bei Serien ist die nächste kommende Staffel vorausgewählt, sonst die letzte. */
export function nextSeason(seasons: Season[], now: number = Date.now()): number | null {
  const next = seasons.find((s) => !s.airDate || daysUntil(s.airDate, now) > 0) ?? seasons.at(-1);
  return next?.season ?? null;
}

/** Im Januar das Vorjahr, sonst null: dann zeigt die Startseite den Rückblick. */
export function reviewYear(now: number = Date.now()): number | null {
  const d = new Date(now);
  return d.getMonth() === 0 ? d.getFullYear() - 1 : null;
}
