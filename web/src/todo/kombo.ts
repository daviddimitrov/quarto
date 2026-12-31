import type { Task } from "./types";

const MINUTE = 60_000;

/** Läuft nach jedem Abhaken: Wer bis `ende` das nächste To-do schafft, steigt eine Stufe höher. */
export interface Kombo {
  stufe: number;
  start: number;
  ende: number;
}

/** Zeit fürs nächste To-do: Durchschnitt der offenen, zwischen 5 und 15 Minuten. Ohne Dauer zählt nicht mit. */
export function komboDauer(offen: Task[]): number {
  const minuten = offen.map((t) => t.duration ?? 0).filter((m) => m > 0);
  const schnitt = minuten.reduce((a, b) => a + b, 0) / (minuten.length || 1);
  return Math.min(15, Math.max(5, schnitt)) * MINUTE;
}

export function komboWeiter(alt: Kombo | null, offen: Task[], jetzt: number): Kombo {
  const stufe = alt && jetzt < alt.ende ? alt.stufe + 1 : 1;
  // Nichts mehr offen: kein Countdown, der ins Leere läuft
  return { stufe, start: jetzt, ende: offen.length ? jetzt + komboDauer(offen) : jetzt };
}
