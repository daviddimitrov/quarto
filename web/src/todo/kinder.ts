/** Kinder ohne React: Felder, Auswahllisten, Alter und Stand der Angaben. „Heute“ kommt immer von der API. */

import { parseIso } from "./dates";
import type { Kind, KindWert } from "./types";

export type Gruppe = "groessen" | "gesundheit" | "nummern";
export interface Feld {
  key: string;
  label: string;
  /** Auswahlliste, sonst Eingabefeld */
  optionen?: string[];
  einheit?: string;
  lang?: boolean;
  datum?: boolean;
}

const bis = (von: number, ende: number, schritt = 1) => Array.from({ length: Math.floor((ende - von) / schritt) + 1 }, (_, i) => String(von + i * schritt));

export const FELDER: Record<Gruppe, Feld[]> = {
  groessen: [
    { key: "kleidung", label: "Kleidung", optionen: bis(44, 176, 6) },
    { key: "schuhe", label: "Schuhe", optionen: bis(16, 42) },
    { key: "groesse", label: "Größe", einheit: "cm" },
    { key: "gewicht", label: "Gewicht", einheit: "kg" },
    { key: "muetze", label: "Mütze", optionen: bis(33, 59, 2) },
    { key: "windeln", label: "Windeln", optionen: bis(0, 8) },
  ],
  gesundheit: [
    { key: "allergien", label: "Allergien", lang: true },
    { key: "unvertraeglichkeiten", label: "Unverträglichkeiten", lang: true },
    { key: "medikamente", label: "Medikamente und Dosis", lang: true },
    { key: "blutgruppe", label: "Blutgruppe", optionen: ["A+", "A−", "B+", "B−", "AB+", "AB−", "0+", "0−"] },
  ],
  nummern: [
    { key: "krankenkasse", label: "Krankenkasse" },
    { key: "versichertennummer", label: "Versichertennummer" },
    { key: "steuer_id", label: "Steuer-ID" },
    { key: "ausweis", label: "Ausweisnummer" },
    { key: "ausweis_bis", label: "Ausweis gültig bis", datum: true },
  ],
};

export const GRUPPEN: Record<Gruppe, string> = { groessen: "Größen", gesundheit: "Gesundheit", nummern: "Nummern" };

export const ROLLEN = ["Kinderärztin", "Zahnärztin", "Kita", "Schule", "Hebamme", "Babysitter", "Großeltern", "Giftnotruf"];

/** Volle Monate zwischen zwei Tagen. */
function monate(von: string, heute: string): number {
  const a = parseIso(von);
  const b = parseIso(heute);
  return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
}

const tage = (von: string, heute: string) => Math.round((parseIso(heute).getTime() - parseIso(von).getTime()) / 86_400_000);
const zahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/**
 * Je älter, desto gröber: Tage, ab 1 Woche Wochen, ab 3 Monaten Monate, ab 1 Jahr Jahre und Monate,
 * ab 3 Jahren volle halbe Jahre („6½ Jahre“). Vor der Geburt der Termin, auch wenn er schon vorbei ist. */
export function alter({ geburtstag, erwartet }: Pick<Kind, "geburtstag" | "erwartet">, heute: string): string {
  if (erwartet) return geburtstag ? `Noch nicht geboren, Termin im ${parseIso(geburtstag).toLocaleDateString("de-DE", { month: "long", year: "numeric" })}` : "Noch nicht geboren";
  if (!geburtstag || geburtstag > heute) return "";
  const m = monate(geburtstag, heute);
  const t = tage(geburtstag, heute);
  if (t < 7) return zahl(t, "Tag", "Tage");
  if (m < 3) return zahl(Math.floor(t / 7), "Woche", "Wochen");
  if (m >= 36) {
    const halbe = Math.floor(m / 6);
    return `${Math.floor(halbe / 2)}${halbe % 2 ? "½" : ""} Jahre`;
  }
  const jahre = Math.floor(m / 12);
  return [jahre && zahl(jahre, "Jahr", "Jahre"), m % 12 && zahl(m % 12, "Monat", "Monate")].filter(Boolean).join(", ");
}

export type Tier = "tiger" | "ziege";

/**
 * Chinesisches Tierzeichen, vor der Geburt nach dem errechneten Termin.
 * shortcut: nur die beiden gezeichneten Jahre, alle anderen Kinder behalten den Buchstaben.
 */
export function tierzeichen(geburtstag: string): Tier | null {
  if (geburtstag >= "2022-02-01" && geburtstag < "2023-01-22") return "tiger";
  if (geburtstag >= "2027-02-06" && geburtstag < "2028-01-26") return "ziege";
  return null;
}

/** Größen gelten nach 4 Monaten als alt, dann fragt die Kachel „noch richtig?“. */
export const veraltet = (w: KindWert, heute: string) => monate(w.stand, heute) >= 4;

export function standText(w: KindWert, heute: string): string {
  const m = monate(w.stand, heute);
  const t = tage(w.stand, heute);
  if (t <= 0) return "heute";
  const vor = m > 0 ? `vor ${zahl(m, "Monat", "Monaten")}` : `vor ${zahl(t, "Tag", "Tagen")}`;
  return veraltet(w, heute) ? `${vor}, noch richtig?` : vor;
}

/** Wert mit Einheit („108“ wird „108 cm“), Datum deutsch. */
export function anzeige(feld: Feld, wert: string): string {
  if (feld.datum) return parseIso(wert).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  return feld.einheit && /^[\d.,]+$/.test(wert) ? `${wert} ${feld.einheit}` : wert;
}

/** „keine“ ist auch eine Angabe, aber kein Grund für die Warnkarte. */
export const allergieWarnung = (kind: Kind) => {
  const text = kind.werte.allergien?.wert ?? "";
  return text && !/^kein/i.test(text) ? text : "";
};

/** Nur geänderte Angaben und bestätigte („Stimmt noch“) gehen an die API. */
export function aenderungen(kind: Kind, form: Record<string, string>, bestaetigt: string[] = []): Record<string, string> {
  return Object.fromEntries(Object.entries(form).filter(([key, wert]) => wert.trim() !== (kind.werte[key]?.wert ?? "") || (wert.trim() && bestaetigt.includes(key))));
}

export const telLink = (telefon: string) => `tel:${telefon.replace(/[^\d+]/g, "")}`;
export const kartenLink = (adresse: string) => `https://maps.apple.com/?q=${encodeURIComponent(adresse)}`;
