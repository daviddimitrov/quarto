/** Auswertung als PDF (A4 quer, schwarz auf weiß). Selbst geschrieben, weil Drucken in der App vom iPhone-Homescreen nicht verlässlich geht. */

import { auswertung, BEWERTET, datumText, FELDER, STUFEN, tageText, vergleich, verlauf, type Eintrag, type Tagebuch } from "./tagebuch";

const BREITE = 842;
const HOEHE = 595;
const RAND = 36;
const ZEILE = 15;

/** Text für die Standardschrift (WinAnsi): Umlaute und × liegen dort wie in Latin-1. */
export const text = (x: number, y: number, s: string, size = 9, fett = false) =>
  `BT /${fett ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${s.replace(/[\\()]/g, "\\$&")}) Tj ET\n`;
const linie = (y: number) => `0.8 G 0.5 w ${RAND} ${y} m ${BREITE - RAND} ${y} l S\n`;

/** Schlecht orange, mittel hellgrau, gut dunkelblau: auch schwarz-weiß gedruckt verschieden hell. Dahinter die Farbe der Zahl. */
const FARBEN = [
  ["0.87 0.46 0.08", "0 g"],
  ["0.80 0.79 0.84", "0 g"],
  ["0.14 0.31 0.72", "1 g"],
];
const flaeche = (x: number, y: number, w: number, h: number, farbe: string) => `${farbe} rg ${x.toFixed(2)} ${y} ${w.toFixed(2)} ${h} re f 0 g\n`;

/** Balken je Feld in drei Spalten, darunter jeder Tag als Kästchen. */
function diagramme(tage: Eintrag[], oben: number): string {
  let s = text(RAND, oben, "Dosisvergleich (Zahl der Tage)", 13, true);
  STUFEN.forEach((stufe, i) => {
    s += flaeche(560 + i * 80, oben - 1, 9, 9, FARBEN[i][0]) + text(573 + i * 80, oben, stufe);
  });
  vergleich(tage).forEach((v, i) => {
    const x = RAND + (i % 3) * 264;
    let y = oben - 28 - Math.floor(i / 3) * 84;
    s += text(x, y, v.feld.label, 10, true);
    for (const z of v.zeilen) {
      y -= 15;
      s += text(x, y, z.dosis);
      const summe = z.anzahl.reduce((a, b) => a + b, 0);
      let links = x + 36;
      z.anzahl.forEach((n, stufe) => {
        const breite = (n / summe) * 204;
        if (n) s += flaeche(links, y - 3, breite - 1, 12, FARBEN[stufe][0]);
        // Ist das Stück zu schmal, steht die Zahl nur in der Auswertung auf Seite 1
        if (breite > 8) s += `${FARBEN[stufe][1]}\n${text(Number((links + breite / 2 - 3).toFixed(2)), y, String(n), 8, true)}0 g\n`;
        links += breite;
      });
    }
  });
  let y = oben - 296;
  s += text(RAND, y, "Verlauf (ein Kästchen je Tag, oben die Dosis in mg)", 13, true);
  y -= 22;
  const abschnitte = verlauf(tage);
  const breite = Math.min(16, (BREITE - 2 * RAND - 90 - 5 * abschnitte.length) / abschnitte.reduce((n, a) => n + a.tage.length, 0));
  BEWERTET.forEach((f, i) => {
    s += text(RAND, y - 18 - i * 18, f.kurz);
  });
  let x = RAND + 90;
  for (const a of abschnitte) {
    s += text(Number(x.toFixed(2)), y, String(parseInt(a.dosis)), 9, true);
    for (const t of a.tage) {
      BEWERTET.forEach((f, i) => {
        const stufe = f.optionen.indexOf(t.werte[f.key]);
        if (stufe >= 0) s += flaeche(x, y - 22 - i * 18, breite * 0.85, 14, FARBEN[stufe][0]);
      });
      x += breite;
    }
    x += 5;
  }
  return s;
}

/** Inhalt jeder Seite: erst die Blöcke je Dosis in zwei Spalten, dann die Diagramme, dann die Tabelle aller Tage. */
export function seiten(t: Tagebuch): string[] {
  const tage = t.eintraege;
  const oben = HOEHE - RAND - 16;
  let blatt = text(RAND, oben, "Tagebuch", 18, true);
  if (tage.length) blatt += text(RAND, oben - 18, `${datumText(tage[0].datum)} bis ${datumText(tage[tage.length - 1].datum)}, ${tageText(tage.length)}`, 10);
  auswertung(tage).forEach((b, i) => {
    const x = RAND + (i % 2) * 390;
    let y = oben - 56 - Math.floor(i / 2) * 235;
    blatt += text(x, y, `${b.dosis} (${tageText(b.tage)})`, 13, true);
    for (const z of b.zeilen) {
      y -= ZEILE + 3;
      blatt += text(x, y, `${z.label}:`, 10) + text(x + 150, y, z.text, 10);
    }
  });
  const blaetter = tage.length ? [blatt, diagramme(tage, oben)] : [blatt];
  const spalte = (i: number) => (i ? RAND + 58 + (i - 1) * 65 : RAND);
  const proSeite = Math.floor((oben - RAND - 30) / ZEILE);
  for (let von = 0; von < tage.length; von += proSeite) {
    let y = oben;
    let s = text(RAND, y, "Alle Tage", 13, true);
    y -= 24;
    s += ["Datum", ...FELDER.map((f) => f.kurz)].map((k, i) => text(spalte(i), y, k, 9, true)).join("") + linie(y - 4);
    for (const e of tage.slice(von, von + proSeite)) {
      y -= ZEILE;
      s += [datumText(e.datum), ...FELDER.map((f) => e.werte[f.key] ?? "-")].map((k, i) => text(spalte(i), y, k)).join("") + linie(y - 4);
    }
    blaetter.push(s);
  }
  return blaetter;
}

export const pdf = (t: Tagebuch): File => pdfDatei(seiten(t), "Tagebuch.pdf", BREITE, HOEHE);

/** PDF aus fertigen Seiteninhalten. */
export function pdfDatei(blaetter: string[], name: string, breite: number, hoehe: number): File {
  const font = (schrift: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${schrift} /Encoding /WinAnsiEncoding >>`;
  const objekte = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${blaetter.length} /Kids [${blaetter.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    font("Helvetica"),
    font("Helvetica-Bold"),
    ...blaetter.flatMap((s, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${breite} ${hoehe}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${s.length} >>\nstream\n${s}endstream`,
    ]),
  ];
  let datei = "%PDF-1.4\n";
  const stellen = objekte.map((o, i) => {
    const stelle = datei.length;
    datei += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(stelle).padStart(10, "0")} 00000 n \n`;
  });
  const xref = datei.length;
  datei += `xref\n0 ${objekte.length + 1}\n0000000000 65535 f \n${stellen.join("")}trailer\n<< /Size ${objekte.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Ein Zeichen = ein Byte, sonst stimmen die Stellen oben nicht
  return new File([Uint8Array.from(datei, (c) => c.charCodeAt(0))], name, { type: "application/pdf" });
}
