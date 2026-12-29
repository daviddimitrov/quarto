/** Auszeit ohne React: Urlaub pausiert die Arbeit, eine Reise alles Private mit „nur zu Hause“. Gerechnet wird in collect_today.py. */

import { addDays, daysUntil, formatDay, isoDate, parseIso } from "./dates";
import type { Profile, Task } from "./types";

/** Namen wie im Profil der API: vacation = Urlaub, travel = Reise. */
export type Art = "vacation" | "travel";
export type Zeit = { von: string; bis: string };
/** Während der Auswahl im Kalender fehlt erst das Ende. */
export type Wahl = { von: string; bis: string | null } | null;
export type Schritt = "art" | Art | "zuhause" | "fertig";
export type AuszeitBody = { vacation?: Zeit | null; travel?: Zeit | null; zuhause?: Record<string, boolean> };

export const ART_NAME: Record<Art, string> = { vacation: "Urlaub", travel: "Verreist" };
export const ART_ICON: Record<Art, string> = { vacation: "bi-briefcase", travel: "bi-airplane" };

/** Gespeicherte Auszeit, solange sie ansteht oder läuft. */
export function auszeitVon(p: Profile | null, art: Art, now: number = Date.now()): Zeit | null {
  const [von, bis] = art === "vacation" ? [p?.vacationFrom, p?.vacationTo] : [p?.travelFrom, p?.travelTo];
  return von && bis && daysUntil(bis, now) >= 0 ? { von, bis } : null;
}

export const laeuft = (z: Zeit, now: number = Date.now()) => daysUntil(z.von, now) <= 0;

/** Hinweis in Heute, solange eine Auszeit ansteht oder läuft. */
export function auszeitText(art: Art, z: Zeit, now: number = Date.now()): string {
  if (!laeuft(z, now)) return `${ART_NAME[art]} ab ${formatDay(parseIso(z.von))} bis ${formatDay(parseIso(z.bis))}`;
  const rest = daysUntil(z.bis, now) + 1; // heute zählt mit
  return `Noch ${rest === 1 ? "1 Tag" : `${rest} Tage`} ${art === "vacation" ? "Urlaub" : "verreist"}`;
}

export const tage = (z: Zeit) => Math.round((parseIso(z.bis).getTime() - parseIso(z.von).getTime()) / 86_400_000) + 1;

/** „Mo., 8. Feb. bis Fr., 19. Feb. · 12 Tage“ */
export const zeitText = (z: Zeit) => `${formatDay(parseIso(z.von))} bis ${formatDay(parseIso(z.bis))} · ${tage(z) === 1 ? "1 Tag" : `${tage(z)} Tage`}`;

/** Tipp im Kalender: erst der erste, dann der letzte Tag. Danach oder vor dem ersten Tag beginnt die Auswahl neu. */
export const getippt = (w: Wahl, tag: string): Wahl => (!w || w.bis || tag < w.von ? { von: tag, bis: null } : { ...w, bis: tag });

/** Tage eines Monats mit führenden Lücken bis Montag. `monat` ist der Erste als ISO-Datum. */
export function monatsTage(monat: string): (string | null)[] {
  const erster = parseIso(monat);
  const luecken = Array<null>((erster.getDay() + 6) % 7).fill(null);
  const anzahl = new Date(erster.getFullYear(), erster.getMonth() + 1, 0).getDate();
  return [...luecken, ...Array.from({ length: anzahl }, (_, i) => isoDate(addDays(erster, i)))];
}

export const ersterImMonat = (iso: string) => `${iso.slice(0, 7)}-01`;

export function monatWeiter(monat: string, um: number): string {
  const d = parseIso(monat);
  return isoDate(new Date(d.getFullYear(), d.getMonth() + um, 1));
}

/** Private Serien und Deadlines, die bis zum Ende der Reise anstehen. Nur danach fragt der Wizard. */
export const stehtAn = (tasks: Task[], bis: string): Task[] =>
  tasks.filter((t) => {
    const termin = t.longTerm ? t.deadline : t.dueDate;
    return !!termin && termin <= bis && !t.evergreen && !t.spontan && !t.inaktiv;
  });

export function schritte(arten: Art[], fragen: number): Schritt[] {
  return ["art", ...arten, ...(arten.includes("travel") && fragen > 0 ? (["zuhause"] as const) : []), "fertig"];
}
