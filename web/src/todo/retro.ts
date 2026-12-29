/** Retro Romantico ohne React: Seiten beim Ausfüllen und beim gemeinsamen Durchgehen. */

import { parseIso } from "./dates";
import type { RetroAntworten, RetroData, RetroFrueher, RetroGespraech, RetroRunde, RetroWunsch } from "./types";

/** Dieselben Listen prüft retro.py. */
export const WORTE = ["verliebt", "vertraut", "albern", "geborgen", "eingespielt", "müde", "gehetzt", "angespannt", "einsam", "hoffnungsvoll"];
export const GEFUEHLE = ["überfordert", "traurig", "allein", "nicht gesehen", "unsicher", "wütend", "enttäuscht"];
export const NAEHE = ["weit weg", "eher fern", "mittendrin", "nah", "ganz nah"];
export const WUNSCH: { key: Exclude<RetroWunsch, "">; text: string }[] = [
  { key: "ja", text: "Ja, gern" },
  { key: "anders", text: "Ja, aber anders" },
  { key: "nicht", text: "Gerade nicht" },
];
export const PAUSE_MINUTEN = 20;

const tag = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long" });
const tagJahr = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric" });
export const tagText = (iso: string) => tag.format(parseIso(iso));
export const datumText = (iso: string) => tagJahr.format(parseIso(iso));

/** „David und Judith“ */
export const beide = (runde: RetroRunde) => runde.personen.map((p) => p.name).join(" und ");

// ---------- Still ausfüllen ----------

export type Frage = "naehe" | "danke" | "schoen" | "herz" | "fuehlen" | "blick" | "wunsch";

/** Welcher der fünf Schritte oben leuchtet. */
export const SCHRITT: Record<Frage, number> = { naehe: 0, danke: 1, schoen: 2, herz: 3, fuehlen: 3, blick: 3, wunsch: 4 };

export function fragen(a: RetroAntworten): Frage[] {
  return ["naehe", "danke", "schoen", "herz", ...(a.herz.nichts ? [] : (["fuehlen", "blick"] as const)), "wunsch"];
}

const da = (...texte: string[]) => texte.every((t) => t.trim());

/** Alles ausgefüllt, was auf dieser Seite nicht freiwillig ist. */
export function beantwortet(frage: Frage, a: RetroAntworten): boolean {
  switch (frage) {
    case "naehe":
      return a.naehe > 0 && a.worte.length > 0;
    case "danke":
      return a.danke.length > 0 && a.danke.every((d) => da(d.was, d.zeigt));
    case "schoen":
      return da(a.moment, a.gelungen);
    case "herz":
      return a.herz.nichts || da(a.herz.situation);
    case "fuehlen":
      return a.herz.gefuehle.length > 0 && da(a.herz.brauche);
    case "blick":
      return da(a.herz.blick);
    case "wunsch":
      return da(a.wunsch);
  }
}

const LEER: RetroAntworten = {
  naehe: 0,
  worte: [],
  dahinter: "",
  danke: [],
  moment: "",
  gelungen: "",
  herz: { nichts: false, situation: "", gefuehle: [], brauche: "", blick: "", anteil: "" },
  wunsch: "",
};

/** Womit das Ausfüllen beginnt: der eigene Entwurf, sonst leer mit einem verschobenen Thema vom letzten Mal. */
export function entwurf(data: RetroData): RetroAntworten {
  const ich = data.runde?.personen.findIndex((p) => p.ich) ?? -1;
  const eigene = data.runde?.personen[ich]?.antworten;
  if (eigene) return eigene;
  const letzte = data.frueher[0];
  return letzte?.gespraech.verschoben[ich] ? { ...LEER, herz: letzte.personen[ich].antworten.herz } : LEER;
}

// ---------- Gemeinsam durchgehen ----------

/** `wer` ist die Person, um deren Antwort es geht, als Platz in `personen`. */
export type Seite =
  | { art: "rueckblick" | "naehe" | "gelungen" | "leicht" | "atemzug" | "mitnehmen" | "gefuehl" | "ausatmen" | "schluss"; schritt: number }
  | { art: "danke"; schritt: number; wer: number; nr: number }
  | { art: "moment" | "vorlesen" | "gehoert" | "ergaenzen" | "verstehen" | "schritt" | "wunsch"; schritt: number; wer: number };

const HERZ = ["vorlesen", "gehoert", "ergaenzen", "verstehen", "schritt"] as const;

/** Alle Seiten der Reihe nach. Hängt nur an den Antworten, damit der gemerkte Platz gültig bleibt. */
export function seiten(runde: RetroRunde, letzte?: RetroFrueher): Seite[] {
  // Wer beginnt, wechselt mit jedem Schritt
  const reihe = (schritt: number) => ((runde.nr + schritt) % 2 ? [1, 0] : [0, 1]);
  const antworten = (wer: number) => runde.personen[wer].antworten as RetroAntworten;
  const themen = reihe(3).filter((wer) => !antworten(wer).herz.nichts);
  return [
    ...(letzte ? [{ art: "rueckblick", schritt: 0 } as const] : []),
    { art: "naehe", schritt: 0 },
    ...reihe(1).flatMap((wer) => antworten(wer).danke.map((_, nr) => ({ art: "danke", schritt: 1, wer, nr }) as const)),
    ...reihe(2).map((wer) => ({ art: "moment", schritt: 2, wer }) as const),
    { art: "gelungen", schritt: 2 },
    ...(themen.length ? [{ art: "atemzug", schritt: 3 } as const] : [{ art: "leicht", schritt: 3 } as const]),
    ...themen.flatMap((wer) => HERZ.map((art) => ({ art, schritt: 3, wer }) as const)),
    ...reihe(4).map((wer) => ({ art: "wunsch", schritt: 4, wer }) as const),
    { art: "mitnehmen", schritt: 5 },
    { art: "gefuehl", schritt: 5 },
    { art: "ausatmen", schritt: 5 },
    { art: "schluss", schritt: 5 },
  ];
}

export const beimThema = (s: Seite) => (HERZ as readonly string[]).includes(s.art);

/** Nächste oder vorige Seite, ein verschobenes Thema wird übersprungen. */
export function blaettern(alle: Seite[], von: number, richtung: 1 | -1, verschoben: boolean[]): number {
  let i = von + richtung;
  while (alle[i] && beimThema(alle[i]) && "wer" in alle[i] && verschoben[(alle[i] as { wer: number }).wer]) i += richtung;
  return Math.min(alle.length - 1, Math.max(0, i));
}

/** „Direkt zu den Wünschen“: alles, was noch nicht besprochen ist, liegt beim nächsten Mal wieder bereit. */
export function zuDenWuenschen(alle: Seite[], g: RetroGespraech): RetroGespraech {
  const offen = alle.slice(g.seite).flatMap((s) => (beimThema(s) && "wer" in s ? [s.wer] : []));
  return { ...g, pause: 0, verschoben: g.verschoben.map((v, wer) => v || offen.includes(wer)), seite: alle.findIndex((s) => s.art === "wunsch") };
}

/** Was ihr mitnehmt: kleine Schritte und Wünsche samt Antwort. */
export function mitgenommen(personen: { name: string; antworten: RetroAntworten | null }[], g: RetroGespraech): { titel: string; text: string; antwort?: string }[] {
  return [
    ...g.schritte.filter(Boolean).map((text) => ({ titel: "Euer Schritt", text })),
    ...personen.map((p, i) => ({ titel: `Wunsch von ${p.name}`, text: p.antworten?.wunsch ?? "", antwort: WUNSCH.find((w) => w.key === g.wuensche[i])?.text })),
  ];
}

export function pauseText(bis: number, jetzt: number): string {
  const minuten = Math.ceil((bis - jetzt) / 60_000);
  return minuten === 1 ? "Noch 1 Minute" : `Noch ${minuten} Minuten`;
}
