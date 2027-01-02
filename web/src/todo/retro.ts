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

/** Auf jeder Seite steht nur eine Sache: `oben` klein, `text` groß, `unten` leise. `wer` ist der Platz in `personen`. */
export type Seite = { schritt: number; /** Gehört zum Thema dieser Person */ thema?: number } & (
  | { art: "titel"; text: string }
  | { art: "text"; oben: string; text: string; unten?: string }
  | { art: "naehe" | "vorsatz" | "antwort"; wer: number }
  | { art: "atemzug" | "schluss" }
);

/** Judith beginnt, dann David (Davids Wunsch). Plätze in `personen`, die nach Namen sortiert sind. */
const REIHE = [1, 0];

/** Alle Seiten der Reihe nach. Hängt nur an den Antworten, damit der gemerkte Platz gültig bleibt. */
export function seiten(runde: RetroRunde, letzte?: RetroFrueher): Seite[] {
  const name = (wer: number) => runde.personen[wer].name;
  const antworten = (wer: number) => runde.personen[wer].antworten as RetroAntworten;
  const titel = (schritt: number, text: string): Seite => ({ art: "titel", schritt, text });
  const text = (schritt: number, oben: string, text: string, unten?: string): Seite => ({ art: "text", schritt, oben, text, unten });
  const jeder = (seitenVon: (wer: number) => Seite[]) => REIHE.flatMap(seitenVon);

  const thema = (wer: number): Seite[] => {
    const h = antworten(wer).herz;
    if (h.nichts) return [];
    const [ich, du] = [name(wer), name(1 - wer)];
    return [
      text(3, `${ich}s Thema`, h.situation, `${du}, hör nur zu. Du musst nichts lösen.`),
      text(3, `${ich} fühlt sich dabei`, h.gefuehle.join(", ")),
      text(3, `${ich} braucht`, h.brauche),
      text(3, "Jemand, der euch beide mag, sieht", h.blick),
      ...(h.anteil ? [text(3, `${ich}s Anteil`, h.anteil)] : []),
      text(3, `${du} wiederholt`, "„Ich habe gehört, dass du …“", `${ich}, stimmt das so?`),
      text(3, `${ich} ergänzt`, "Was fehlt noch, damit es stimmt?", `${du} wiederholt, bis ${ich} sagt: Ja, genau.`),
      text(3, `${du} sagt`, "„Ich kann verstehen, dass …“", "Verstehen heißt nicht zustimmen."),
      { art: "vorsatz", schritt: 3, wer } as Seite,
    ].map((s) => ({ ...s, thema: wer }));
  };
  const themen = jeder(thema);

  return [
    ...(letzte
      ? [
          titel(0, "Letztes Mal"),
          ...letzte.gespraech.schritte.filter(Boolean).map((s) => text(0, "Euer Vorsatz", s, "Was ist daraus geworden?")),
          ...jeder((wer) => [text(0, `${letzte.personen[wer].name}s Wunsch`, letzte.personen[wer].antworten.wunsch, "Was ist daraus geworden?")]),
        ]
      : []),
    titel(0, "Wie geht es euch?"),
    ...jeder((wer) => [{ art: "naehe", schritt: 0, wer }, text(0, `${name(wer)}s Monat`, antworten(wer).worte.join(", "), antworten(wer).dahinter || "Was steckt dahinter?")]),
    titel(1, "Danke"),
    ...jeder((wer) =>
      antworten(wer).danke.flatMap((d) => [
        text(1, `${name(wer)} sagt Danke`, d.was, `Lies es ${name(1 - wer)} laut vor.`),
        text(1, `${name(wer)} sieht darin`, d.zeigt, `${name(1 - wer)}, wie fühlt es sich an, das zu hören?`),
      ]),
    ),
    titel(2, "Schönste Momente"),
    ...jeder((wer) => [text(2, `${name(wer)}s schönster Moment`, antworten(wer).moment, "Was hast du dabei gefühlt?")]),
    titel(2, "Das lief gut"),
    ...jeder((wer) => [text(2, `Gut hinbekommen, findet ${name(wer)}`, antworten(wer).gelungen, "Wie bekommt ihr mehr davon?")]),
    titel(3, "Auf dem Herzen"),
    ...(themen.length ? [{ art: "atemzug", schritt: 3 } as const, ...themen] : [text(3, "Diesmal liegt niemandem etwas auf dem Herzen", "Was hat es euch leicht gemacht?")]),
    titel(4, "Wünsche"),
    ...jeder((wer) => [text(4, `${name(wer)} wünscht sich`, antworten(wer).wunsch), { art: "antwort", schritt: 4, wer }]),
    text(5, `Erst ${name(1)}, dann ${name(0)}`, "„Ich gehe jetzt mit dem Gefühl …“"),
    { art: "schluss", schritt: 5 },
  ];
}

/** Nächste oder vorige Seite, ein verschobenes Thema wird übersprungen. */
export function blaettern(alle: Seite[], von: number, richtung: 1 | -1, verschoben: boolean[]): number {
  let i = von + richtung;
  while (alle[i]?.thema !== undefined && verschoben[alle[i].thema as number]) i += richtung;
  return Math.min(alle.length - 1, Math.max(0, i));
}

/** „Direkt zu den Wünschen“: alles, was noch nicht besprochen ist, liegt beim nächsten Mal wieder bereit. */
export function zuDenWuenschen(alle: Seite[], g: RetroGespraech): RetroGespraech {
  const offen = alle.slice(g.seite).map((s) => s.thema);
  return { ...g, pause: 0, verschoben: g.verschoben.map((v, wer) => v || offen.includes(wer)), seite: alle.findIndex((s) => s.schritt === 4) };
}

/** Was ihr mitnehmt: Vorsätze und Wünsche samt Antwort. */
export function mitgenommen(personen: { name: string; antworten: RetroAntworten | null }[], g: RetroGespraech): { titel: string; text: string; antwort?: string }[] {
  return [
    ...g.schritte.filter(Boolean).map((text) => ({ titel: "Euer Vorsatz", text })),
    ...personen.map((p, i) => ({ titel: `Wunsch von ${p.name}`, text: p.antworten?.wunsch ?? "", antwort: WUNSCH.find((w) => w.key === g.wuensche[i])?.text })),
  ];
}

export function pauseText(bis: number, jetzt: number): string {
  const minuten = Math.ceil((bis - jetzt) / 60_000);
  return minuten === 1 ? "Noch 1 Minute" : `Noch ${minuten} Minuten`;
}
