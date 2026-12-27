/** Bauchtagebuch ohne React: Felder, Phasen, Auswertung. Plan und Pflichtfelder prüft die API (bauchtagebuch.py). */

import { parseIso } from "./dates";
import type { Eintrag, Feld, Tagebuch, Werte } from "./tagebuch";
import type { DoneItem, Task } from "./types";

export type Phase = { von: string; bis: string; art: "normal" | "ohne" | "gegenprobe" | "info"; lebensmittel: string; hinweis: string };
/** To-do vor einer Phase, `von` ist ihr erster Tag. */
export type Wechsel = { von: string; name: string; hinweis: string; erledigt: boolean };
export type Bauchtagebuch = Tagebuch & { plan: string; phasen: Phase[]; wechsel: Wechsel[] };

const STARK_KEINE = ["stark", "leicht", "keine"];
const SCHLECHTESTES = "Bei mehreren Malen das Schlechteste";

export const FELDER: Feld[] = [
  { key: "stuhlgang", label: "Stuhlgang", kurz: "Stuhl", frage: "Wie oft Stuhlgang?", icon: "bi-calendar-check", optionen: ["keiner", "1×", "2×", "3× oder mehr"] },
  { key: "form", label: "Form", kurz: "Form", frage: "Wie war die Form?", icon: "bi-water", optionen: ["flüssig", "flockig", "geformt"], hinweis: SCHLECHTESTES },
  { key: "drang", label: "Drang", kurz: "Drang", frage: "Wie war der Drang?", icon: "bi-stopwatch", optionen: ["stark", "leicht", "keiner"], hinweis: SCHLECHTESTES },
  { key: "blaehungen", label: "Blähungen", kurz: "Blähung", frage: "Blähungen?", icon: "bi-wind", optionen: STARK_KEINE },
  { key: "schmerzen", label: "Bauchschmerzen", kurz: "Schmerz", frage: "Bauchschmerzen?", icon: "bi-activity", optionen: STARK_KEINE },
  { key: "diaet", label: "Diät eingehalten", kurz: "Diät", frage: "Diät eingehalten?", icon: "bi-check2-circle", optionen: ["nein", "teilweise", "ja"] },
  { key: "gegessen", label: "Gegessen oder getrunken", kurz: "Gegessen", frage: "Was davon gab es heute?", icon: "bi-cup-hot", optionen: ["Milchprodukte", "Kaffee", "Gluten", "Zwiebeln/Knoblauch", "Hülsenfrüchte", "Süßstoffe", "Alkohol"], mehrfach: true },
  { key: "krank", label: "Krank", kurz: "Krank", frage: "Warst du krank?", icon: "bi-thermometer-half", optionen: ["nein", "ja"] },
];

// ---------- Phasen ----------

export const phaseAm = (phasen: Phase[], datum: string) => phasen.find((p) => p.von <= datum && datum <= p.bis);

export function phaseName(p: Phase): string {
  if (p.art === "ohne") return `Ohne ${p.lebensmittel}`;
  if (p.art === "gegenprobe") return `Gegenprobe ${p.lebensmittel}`;
  return p.art === "normal" ? "Normal" : p.hinweis || "Info";
}

export const tagNr = (p: Phase, datum: string) => Math.round((parseIso(datum).getTime() - parseIso(p.von).getTime()) / 86_400_000) + 1;
export const phaseTage = (p: Phase) => tagNr(p, p.bis);

/** „Ohne Nüsse, Tag 2 von 5“, null außerhalb der Phasen. */
export const phaseText = (p: Phase | undefined, datum: string) => (p ? `${phaseName(p)}, Tag ${tagNr(p, datum)} von ${phaseTage(p)}` : null);

const mitDiaet = (p: Phase | undefined) => p?.art === "ohne" || p?.art === "gegenprobe";

/** Fragen eines Tages: ohne Stuhlgang keine Form und kein Drang, Diät nur in „ohne“ und „gegenprobe“. */
export function sichtbar(werte: Werte, phase: Phase | undefined): Feld[] {
  return FELDER.filter((f) => !(werte.stuhlgang === "keiner" && (f.key === "form" || f.key === "drang")) && !(f.key === "diaet" && !mitDiaet(phase))).map((f) =>
    f.key === "diaet" && phase ? { ...f, frage: phase.art === "ohne" ? `${phase.lebensmittel} weggelassen?` : `Bewusst ${phase.lebensmittel} gehabt?` } : f,
  );
}

// ---------- To-dos in Heute ----------

export const BAUCH_ID = "bauch-heute";
export const wechselId = (w: Wechsel) => `bauch-ab-${w.von}`;

export const bauchTasks = (b: Bauchtagebuch | null): Task[] => (b?.offen ? [{ id: BAUCH_ID, name: "Bauchtagebuch", tageszeit: "abends" }] : []);
export const bauchWechsel = (b: Bauchtagebuch | null): Task[] => (b?.wechsel ?? []).filter((w) => !w.erledigt).map((w) => ({ id: wechselId(w), name: w.name }));
export const bauchDone = (b: Bauchtagebuch | null): DoneItem[] => [
  ...(b?.wechsel ?? []).filter((w) => w.erledigt).map((w) => ({ id: wechselId(w), name: w.name })),
  ...(b && !b.aus && b.eintraege.some((e) => e.datum === b.heute) ? [{ id: BAUCH_ID, name: "Bauchtagebuch" }] : []),
];

// ---------- Auswertung ----------

export type Quote = { gut: number; von: number };
export type Ergebnis = "Verdacht" | "Unklar" | "Kein Hinweis" | "Zu wenig Daten";
export type Zeile = { lebensmittel: string; normal: Quote; ohne: Quote; gegenprobe: Quote; ergebnis: Ergebnis };

/** So viele Tage am Anfang jeder Phase „ohne“ zählen nicht. */
const ANLAUF = 2;
const PROZENTPUNKTE = 30;

export const guterTag = (w: Werte) => w.form === "geformt" && w.drang !== "stark" && w.blaehungen !== "stark" && w.schmerzen !== "stark";

export function zaehlt(e: Eintrag, p: Phase): boolean {
  if (e.werte.krank === "ja" || e.werte.stuhlgang === "keiner") return false;
  if (mitDiaet(p) && e.werte.diaet === "nein") return false;
  return p.art !== "ohne" || tagNr(p, e.datum) > ANLAUF;
}

/** Gute und zählbare Tage in diesen Phasen. */
export function quote(eintraege: Eintrag[], phasen: Phase[]): Quote {
  const tage = eintraege.filter((e) => {
    const p = phaseAm(phasen, e.datum);
    return p && zaehlt(e, p);
  });
  return { gut: tage.filter((e) => guterTag(e.werte)).length, von: tage.length };
}

/** Anteil guter Tage mindestens 30 Prozentpunkte höher. In ganzen Zahlen, damit genau 30 nicht am Runden scheitert. */
const besser = (a: Quote, b: Quote) => 100 * (a.gut * b.von - b.gut * a.von) >= PROZENTPUNKTE * a.von * b.von;

export function ergebnis(normal: Quote, ohne: Quote, gegenprobe: Quote): Ergebnis {
  if (normal.von < 2 || ohne.von < 2 || gegenprobe.von < 1) return "Zu wenig Daten";
  const n = Number(besser(ohne, normal)) + Number(besser(ohne, gegenprobe));
  return n === 2 ? "Verdacht" : n === 1 ? "Unklar" : "Kein Hinweis";
}

/** Eine Zeile je Lebensmittel in der Reihenfolge des Plans. Groß- und Kleinschreibung ist egal. */
export function auswertung({ eintraege, phasen }: Pick<Bauchtagebuch, "eintraege" | "phasen">): Zeile[] {
  const normal = quote(eintraege, phasen.filter((p) => p.art === "normal"));
  const alle = phasen.filter(mitDiaet).map((p) => p.lebensmittel);
  const gleich = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return alle.filter((l, i) => alle.findIndex((x) => gleich(x, l)) === i).map((lebensmittel) => {
    const von = (art: Phase["art"]) => quote(eintraege, phasen.filter((p) => p.art === art && gleich(p.lebensmittel, lebensmittel)));
    const [ohne, gegenprobe] = [von("ohne"), von("gegenprobe")];
    return { lebensmittel, normal, ohne, gegenprobe, ergebnis: ergebnis(normal, ohne, gegenprobe) };
  });
}

/** „4 von 5“, ohne zählbare Tage „–“. */
export const quoteText = (q: Quote) => (q.von ? `${q.gut} von ${q.von}` : "–");
