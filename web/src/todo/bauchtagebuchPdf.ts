/** Bauchtagebuch als PDF (A4 hoch): Übersicht, Phasen, alle Tage in zwei Spalten. Neun Wochen passen auf eine Seite. */

import { auswertung, FELDER, phaseName, quote, quoteText, type Bauchtagebuch } from "./bauchtagebuch";
import { datumText, NICHTS, tageText } from "./tagebuch";
import { pdfDatei, text } from "./tagebuchPdf";

const BREITE = 595;
const HOEHE = 842;
const RAND = 36;
const KLEIN = 6.5;
const ZEILE = 10.5;
const TAGZEILE = 9.3;

/** Zeichen der Standardschrift, die nicht wie in Latin-1 liegen. Was sie gar nicht hat, wird „?“. */
const WINANSI: Record<string, string> = { "–": "\x96", "—": "\x97", "„": "\x84", "“": "\x93", "”": "\x94", "‚": "\x82", "‘": "\x91", "’": "\x92", "…": "\x85", "€": "\x80" };
const t = (x: number, y: number, s: string, size = 8.5, fett = false) => text(x, y, [...s].map((c) => WINANSI[c] ?? (c > "\xff" ? "?" : c)).join(""), size, fett);
const strich = (y: number, von = RAND, bis = BREITE - RAND) => `0.8 G 0.5 w ${von} ${y} m ${bis} ${y} l S\n`;

/** Umbruch an Leerzeichen nach Zeichenzahl, zu lange Wörter werden geteilt. */
function umbruch(s: string, zeichen: number): string[] {
  const zeilen = [""];
  for (const wort of s.split(/\s+/).flatMap((w) => w.match(new RegExp(`.{1,${zeichen}}`, "gu")) ?? [])) {
    const letzte = zeilen[zeilen.length - 1];
    if (letzte && letzte.length + wort.length >= zeichen) zeilen.push(wort);
    else zeilen[zeilen.length - 1] = letzte ? `${letzte} ${wort}` : wort;
  }
  return zeilen;
}

/** In der Tagesliste ist es eng: „Kaffee, Gluten“ wird „Ka Gl“, erklärt in der Legende. */
const kuerzel = (option: string) => option.slice(0, 2);
const GEGESSEN = FELDER.find((f) => f.key === "gegessen")?.optionen ?? [];
const zelle = (key: string, wert: string | undefined) => {
  if (!wert || wert === NICHTS) return "–";
  if (key === "gegessen") return wert.split(", ").map(kuerzel).join(" ");
  return { "3× oder mehr": "3×+", teilweise: "teilw." }[wert] ?? wert;
};
/** x-Abstände in einer Spalte der Tagesliste: Tag, dann FELDER. */
const SPALTEN = [0, 21, 43, 69, 91, 117, 144, 163, 234];
const HAELFTE = 268;

export function seiten(b: Bauchtagebuch): string[] {
  const { eintraege, phasen } = b;
  const oben = HOEHE - RAND - 14;
  let y = oben;
  let s = t(RAND, y, "Bauchtagebuch", 18, true);
  y -= 15;
  if (eintraege.length) s += t(RAND, y, `${datumText(eintraege[0].datum)} bis ${datumText(eintraege[eintraege.length - 1].datum)}, ${tageText(eintraege.length)}`, 9);
  const blaetter: string[] = [];
  const neueSeite = () => {
    blaetter.push(s);
    s = "";
    y = oben;
  };
  /** Tabelle mit Umbruch, `max` = Zeichen je Spalte. */
  const tabelle = (titel: string, xs: number[], max: number[], kopf: string[], zeilen: string[][]) => {
    y -= 24;
    s += t(RAND, y, titel, 12, true);
    y -= 14;
    s += kopf.map((k, i) => t(xs[i], y, k, 8, true)).join("") + strich(y - 3.5);
    for (const z of zeilen) {
      const zellen = z.map((c, i) => umbruch(c, max[i]));
      const hoch = Math.max(...zellen.map((c) => c.length));
      if (y - (hoch + 1) * ZEILE < RAND) neueSeite();
      y -= ZEILE + 1.5;
      s += zellen.flatMap((c, i) => c.map((teil, n) => t(xs[i], y - n * ZEILE, teil))).join("");
      y -= (hoch - 1) * ZEILE;
      s += strich(y - 3.5);
    }
  };

  const zeilen = auswertung(b);
  if (zeilen.length) {
    tabelle(
      "Gute Tage je Lebensmittel",
      [RAND, 180, 260, 340, 430],
      [30, 20, 20, 20, 25],
      ["Lebensmittel", "Normal", "Ohne", "Gegenprobe", "Ergebnis"],
      zeilen.map((z) => [z.lebensmittel, quoteText(z.normal), quoteText(z.ohne), quoteText(z.gegenprobe), z.ergebnis]),
    );
    y -= 14;
    s += t(RAND, y, "Hinweise, keine Diagnose. Guter Tag: Form geformt, Drang, Blähungen und Bauchschmerzen höchstens leicht.", 7.5);
    y -= 10;
    s += t(RAND, y, "Nicht gezählt: kranke Tage, Tage ohne Stuhlgang, Diät nicht eingehalten, die ersten zwei Tage jeder Phase „ohne“.", 7.5);
  }
  if (phasen.length) {
    tabelle(
      "Phasen",
      [RAND, 138, 268, 512],
      [30, 27, 54, 12],
      ["Zeitraum", "Phase", "Hinweis", "Gute Tage"],
      phasen.map((p) => [`${datumText(p.von).slice(0, 6)}–${datumText(p.bis)}`, p.art === "info" ? "Info" : phaseName(p), p.hinweis, quoteText(quote(eintraege, [p]))]),
    );
  }

  let rest = eintraege.map((e) => [datumText(e.datum).slice(0, 6), ...FELDER.map((f) => zelle(f.key, e.werte[f.key]))]);
  let titel = "Alle Tage";
  // Nur Überschrift und eine Zeile unten auf der Seite sieht verloren aus
  if (rest.length && y < RAND + 120) neueSeite();
  while (rest.length) {
    if (s) y -= 24;
    s += t(RAND, y, titel, 12, true);
    y -= 14;
    const platz = Math.floor((y - RAND - 16) / TAGZEILE);
    const je = Math.min(platz, Math.max(Math.ceil(rest.length / 2), 1));
    [rest.slice(0, je), rest.slice(je, 2 * je)].forEach((teil, spalte) => {
      if (!teil.length) return;
      const x = RAND + spalte * HAELFTE;
      s += ["Tag", ...FELDER.map((f) => f.kurz)].map((k, i) => t(x + SPALTEN[i], y, k, 6, true)).join("") + strich(y - 3, x, x + HAELFTE - 13);
      teil.forEach((z, n) => {
        const yy = y - (n + 1) * TAGZEILE;
        s += z.map((c, i) => t(x + SPALTEN[i], yy, c, KLEIN)).join("") + strich(yy - 2.3, x, x + HAELFTE - 13);
      });
    });
    s += t(RAND, RAND - 8, `Gegessen: ${GEGESSEN.map((o) => `${kuerzel(o)} ${o}`).join(", ")}`, 7);
    rest = rest.slice(2 * je);
    titel = "Alle Tage (weiter)";
    if (rest.length) neueSeite();
  }
  return [...blaetter, s];
}

export const pdf = (b: Bauchtagebuch): File => pdfDatei(seiten(b), "Bauchtagebuch.pdf", BREITE, HOEHE);
