/** Tagebuch ohne React: Felder, Reihenfolge der Fragen, Auswertung. Pflichtfelder prüft auch die API (tagebuch.py). */

import { addDays, isoDate, parseIso } from "./dates";
import type { DoneItem, Task } from "./types";

export type Feld = { key: string; label: string; kurz: string; frage: string; icon: string; optionen: string[]; mehrfach?: boolean; hinweis?: string };
export type Werte = Record<string, string>;
export type Eintrag = { datum: string; werte: Werte };
export type Tagebuch = { heute: string; start: string; eintraege: Eintrag[]; aus: boolean; offen: boolean };

const SCHLECHT_GUT = ["schlecht", "mittel", "gut"];

/** Optionen immer von schlecht nach gut. */
export const FELDER: Feld[] = [
  { key: "dosis", label: "Dosis", kurz: "Dosis", frage: "Welche Dosis?", icon: "bi-capsule", optionen: ["0 mg", "10 mg", "20 mg", "30 mg"] },
  { key: "einnahme", label: "Einnahme", kurz: "Einnahme", frage: "Wie war die Einnahme?", icon: "bi-clock", optionen: ["vergessen", "später", "pünktlich"] },
  { key: "konzentration", label: "Konzentration", kurz: "Konz.", frage: "Wie war die Konzentration?", icon: "bi-bullseye", optionen: SCHLECHT_GUT },
  { key: "impulskontrolle", label: "Impulskontrolle", kurz: "Impulse", frage: "Wie war die Impulskontrolle?", icon: "bi-lightning-charge", optionen: SCHLECHT_GUT },
  { key: "stimmung", label: "Stimmung", kurz: "Stimmung", frage: "Wie war die Stimmung?", icon: "bi-emoji-smile", optionen: SCHLECHT_GUT },
  { key: "schlaf", label: "Schlaf letzte Nacht", kurz: "Schlaf", frage: "Wie war der Schlaf in der Nacht davor?", icon: "bi-moon", optionen: SCHLECHT_GUT },
  { key: "appetit", label: "Appetit", kurz: "Appetit", frage: "Wie war der Appetit?", icon: "bi-egg-fried", optionen: ["kaum", "weniger", "normal"] },
  { key: "unruhe", label: "Innere Unruhe / Herzklopfen", kurz: "Unruhe", frage: "Innere Unruhe oder Herzklopfen?", icon: "bi-heart-pulse", optionen: ["stark", "leicht", "keine"] },
  { key: "kopfschmerzen", label: "Kopfschmerzen", kurz: "Kopfschm.", frage: "Kopfschmerzen?", icon: "bi-activity", optionen: ["stark", "leicht", "keine"] },
  { key: "wirkung_endet", label: "Wirkung endet", kurz: "Wirkung bis", frage: "Wann hat die Wirkung nachgelassen?", icon: "bi-hourglass-split", optionen: ["mittags", "nachmittags", "abends"] },
  { key: "tief_abends", label: "Tief am Abend", kurz: "Tief", frage: "Gab es abends ein Tief?", icon: "bi-graph-down", optionen: ["stark", "leicht", "keins"] },
];

export const TAGEBUCH_ID = "tagebuch-heute";

export const tagebuchTasks = (t: Tagebuch | null): Task[] => (t?.offen ? [{ id: TAGEBUCH_ID, name: "Tagebuch", tageszeit: "abends" }] : []);

export const tagebuchDone = (t: Tagebuch | null): DoneItem[] => (t && !t.aus && t.eintraege.some((e) => e.datum === t.heute) ? [{ id: TAGEBUCH_ID, name: "Tagebuch" }] : []);

/** Ohne Dosis gibt es keine Einnahme, ohne Einnahme keine Wirkung. */
export function sichtbar(werte: Werte): Feld[] {
  const ohneWirkung = werte.dosis === "0 mg" || werte.einnahme === "vergessen";
  return FELDER.filter((f) => !(f.key === "einnahme" && werte.dosis === "0 mg") && !(f.key === "wirkung_endet" && ohneWirkung));
}

/** Nur die sichtbaren Antworten, ausgeblendete fallen weg. null, solange eine fehlt. */
export function fertig(werte: Werte, felder: Feld[] = sichtbar(werte)): Werte | null {
  return felder.every((f) => werte[f.key]) ? Object.fromEntries(felder.map((f) => [f.key, werte[f.key]])) : null;
}

/** Nächste Frage: die folgende, am Ende die erste noch offene. null, wenn nichts mehr kommt. */
export function naechste(werte: Werte, key: string, felder: Feld[] = sichtbar(werte)): string | null {
  const folgt = felder[felder.findIndex((f) => f.key === key) + 1] ?? felder.find((f) => !werte[f.key]);
  return folgt?.key ?? null;
}

/** Mehrfachauswahl ohne Auswahl. Sonst stehen die Optionen mit Komma getrennt in einem Text. */
export const NICHTS = "nichts";

/** Option an- oder abwählen, Reihenfolge wie im Feld. */
export function umgeschaltet(feld: Feld, wert: string | undefined, option: string): string {
  const an = new Set((wert ?? "").split(", "));
  if (!an.delete(option)) an.add(option);
  return feld.optionen.filter((o) => an.has(o)).join(", ") || NICHTS;
}

/** Tage ohne Eintrag vom Start bis heute, neueste zuerst. */
export function fehlend(t: Pick<Tagebuch, "heute" | "start" | "eintraege">): string[] {
  const da = new Set(t.eintraege.map((e) => e.datum));
  const tage: string[] = [];
  for (let d = t.heute; d >= t.start; d = isoDate(addDays(parseIso(d), -1))) if (!da.has(d)) tage.push(d);
  return tage;
}

export type Block = { dosis: string; tage: number; zeilen: { label: string; text: string }[] };

/** Ein Block je Dosis: „gut 4×, mittel 2×, schlecht 1×“, Zahl und Wort ohne Umbruch dazwischen. */
export function auswertung(eintraege: Eintrag[]): Block[] {
  return FELDER[0].optionen.flatMap((dosis) => {
    const tage = eintraege.filter((e) => e.werte.dosis === dosis);
    if (!tage.length) return [];
    const zeilen = FELDER.slice(1).flatMap((f) => {
      const text = [...f.optionen]
        .reverse()
        .map((o) => [o, tage.filter((e) => e.werte[f.key] === o).length] as const)
        .filter(([, n]) => n)
        .map(([o, n]) => `${o}\u00a0${n}×`)
        .join(", ");
      return text ? [{ label: f.label, text }] : [];
    });
    return [{ dosis, tage: tage.length, zeilen }];
  });
}

/** Felder in den Diagrammen: alles, was sich von schlecht bis gut lesen lässt. */
export const BEWERTET = FELDER.filter((f) => f.key !== "dosis" && f.key !== "einnahme");
export const STUFEN = SCHLECHT_GUT;

export type Vergleich = { feld: Feld; zeilen: { dosis: string; anzahl: number[] }[] };

/** Je Feld und Dosis die Zahl der Tage je Stufe, von schlecht nach gut. */
export function vergleich(eintraege: Eintrag[]): Vergleich[] {
  return BEWERTET.map((feld) => ({
    feld,
    zeilen: FELDER[0].optionen
      .map((dosis) => ({ dosis, anzahl: feld.optionen.map((o) => eintraege.filter((e) => e.werte.dosis === dosis && e.werte[feld.key] === o).length) }))
      .filter((z) => z.anzahl.some(Boolean)),
  })).filter((v) => v.zeilen.length);
}

export type Abschnitt = { dosis: string; tage: { datum: string; werte: Werte }[] };

/** Alle Tage vom ersten bis zum letzten Eintrag, bei jedem Dosiswechsel ein neuer Abschnitt. Tage ohne Eintrag bleiben leer. */
export function verlauf(eintraege: Eintrag[]): Abschnitt[] {
  const abschnitte: Abschnitt[] = [];
  const nach = new Map(eintraege.map((e) => [e.datum, e.werte]));
  const letzter = eintraege[eintraege.length - 1]?.datum ?? "";
  for (let datum = eintraege[0]?.datum; datum && datum <= letzter; datum = isoDate(addDays(parseIso(datum), 1))) {
    const werte = nach.get(datum) ?? {};
    const jetzt = abschnitte[abschnitte.length - 1];
    if (!jetzt || (werte.dosis && werte.dosis !== jetzt.dosis)) abschnitte.push({ dosis: werte.dosis, tage: [{ datum, werte }] });
    else jetzt.tage.push({ datum, werte });
  }
  return abschnitte;
}

export const tageText = (n: number) => (n === 1 ? "1 Tag" : `${n} Tage`);
/** „28.12.2026“ */
export const datumText = (iso: string) => iso.split("-").reverse().join(".");
