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

/** Jetzt verfügbar, Demnächst, Termin offen, Geschaut (einklappbar). Leere Gruppen fallen weg. */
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
    { name: "Geschaut", items: items.filter((m) => m.watched).sort(byDate).reverse(), collapsible: true },
  ];
  return groups.filter((g) => g.items.length);
}

/** Geschaut umschalten, wie es der Server danach sieht. */
export function toggledWatched(m: Media, now: number = Date.now()): Media {
  const watched = !m.watched;
  return { ...m, watched, available: !watched && !!m.releaseDate && daysUntil(m.releaseDate, now) <= 0 };
}

/** Bei Serien ist die nächste kommende Staffel vorausgewählt, sonst die letzte. */
export function nextSeason(seasons: Season[], now: number = Date.now()): number | null {
  const next = seasons.find((s) => !s.airDate || daysUntil(s.airDate, now) > 0) ?? seasons.at(-1);
  return next?.season ?? null;
}
