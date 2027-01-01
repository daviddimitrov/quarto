/** Date Nights ohne React: Resttage, Gültigkeit, Schnelleingabe und Texte. „Heute“ kommt immer von der API. */

import { parseDeadline, parseIso } from "./dates";
import type { DateEvent, DateFilm } from "./types";

const monat = new Intl.DateTimeFormat("de-DE", { month: "long" });
const kurz = new Intl.DateTimeFormat("de-DE", { month: "short" });
const lang = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric" });
const mitTag = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });

export const monatName = (iso: string) => monat.format(parseIso(iso));
export const monatKurz = (iso: string) => kurz.format(parseIso(iso)).replace(".", "");

const daysLeft = (datum: string, heute: string) => Math.round((parseIso(datum).getTime() - parseIso(heute).getTime()) / 86_400_000);

/** Tage bis zum Monatsende, am letzten Tag 0. */
export function resttage(heute: string): number {
  const d = parseIso(heute);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate();
}

/** Noch nicht vorbei: der Tag selbst zählt mit. */
export const aktuell = (e: DateEvent, heute: string) => !e.eingeloest && (!e.datum || e.datum >= heute);

/** Findet diesen Monat statt oder läuft diesen Monat ab. */
export const diesenMonat = (e: DateEvent, heute: string) => aktuell(e, heute) && e.datum.slice(0, 7) === heute.slice(0, 7);

export function wann(e: DateEvent): string {
  if (e.art === "event") return mitTag.format(parseIso(e.datum));
  return e.datum ? `gültig bis ${lang.format(parseIso(e.datum))}` : "ohne Ablauf";
}

/** Pille rechts, leer ohne Datum. */
export function restText(e: DateEvent, heute: string): string {
  if (e.eingeloest) return "eingelöst";
  if (!e.datum) return "";
  const n = daysLeft(e.datum, heute);
  if (n < 0) return e.art === "event" ? "vorbei" : "abgelaufen";
  if (n === 0) return e.art === "event" ? "heute" : "nur heute";
  if (e.art === "event") return n === 1 ? "morgen" : `in ${n} Tagen`;
  return n === 1 ? "noch 1 Tag" : `noch ${n} Tage`;
}

/** Film als Event am Starttag, damit Tage und Farbe gleich gerechnet werden. */
export const filmEvent = (f: DateFilm): DateEvent => ({ id: f.id, art: "event", name: f.title, datum: f.releaseDate ?? "", notiz: "", eingeloest: false });

/** „Kino · Gemeinsam“, „Netflix · Judith“ */
export function filmText(f: DateFilm): string {
  const ort = f.providers?.[0] ?? (f.where === "kino" ? "Kino" : "Film");
  return `${ort} · ${f.wer.join(" + ") || "Gemeinsam"}`;
}

const MONATE = ["jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];

/** „Lesung am 25. Februar“ ist ein Event, „Massage bis 15.3.“ ein Gutschein, ohne Datum ein Gutschein ohne Ablauf. */
export function parseEvent(text: string, now: number = Date.now()): Pick<DateEvent, "art" | "name" | "datum"> {
  const match = /^(.+) (am|bis) (.+)$/i.exec(text);
  if (match) {
    const [, name, wort, tag] = match;
    const zahl = tag.replace(/(\d+)\.?\s*([a-zä]{3})[a-zä]*\.?\s*/i, (alles, d: string, m: string) => {
      const i = MONATE.indexOf(m.toLowerCase());
      return i < 0 ? alles : `${d}.${i + 1}.`;
    });
    const { deadline } = parseDeadline(`${name} bis ${zahl}`, now);
    if (deadline) return { art: wort.toLowerCase() === "am" ? "event" : "gutschein", name: name.trim(), datum: deadline };
  }
  return { art: "gutschein", name: text, datum: "" };
}
