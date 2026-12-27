import { describe, expect, it } from "vitest";

import { auswertung, BEWERTET, fehlend, FELDER, fertig, naechste, sichtbar, tagebuchDone, tagebuchTasks, tageText, vergleich, verlauf, type Tagebuch, type Werte } from "./tagebuch";
import { pdf, seiten } from "./tagebuchPdf";

const voll = (dosis: string, f: Werte = {}): Werte => ({ ...Object.fromEntries(FELDER.map((x) => [x.key, x.optionen[2]])), dosis, ...f });
const t = (f: Partial<Tagebuch> = {}): Tagebuch => ({ heute: "2026-12-31", start: "2026-12-28", eintraege: [], aus: false, offen: true, ...f });

describe("tagebuch", () => {
  it("shows today's entry as open or done", () => {
    expect(tagebuchTasks(null)).toEqual([]);
    expect(tagebuchTasks(t({ offen: false }))).toEqual([]);
    expect(tagebuchTasks(t())[0].tageszeit).toBe("abends");
    expect(tagebuchDone(null)).toEqual([]);
    expect(tagebuchDone(t({ eintraege: [{ datum: "2026-12-31", werte: {} }] }))).toHaveLength(1);
    expect(tagebuchDone(t({ aus: true, eintraege: [{ datum: "2026-12-31", werte: {} }] }))).toEqual([]);
  });

  it("hides what makes no sense without a dose or intake", () => {
    expect(sichtbar({})).toHaveLength(11);
    expect(sichtbar({ dosis: "0 mg" })).toHaveLength(9);
    expect(sichtbar({ dosis: "10 mg", einnahme: "vergessen" }).map((f) => f.key)).not.toContain("wirkung_endet");
  });

  it("is complete only with every visible answer and drops hidden ones", () => {
    expect(fertig({ dosis: "0 mg" })).toBeNull();
    const w = fertig(voll("0 mg"));
    expect(w).not.toHaveProperty("einnahme");
    expect(w).not.toHaveProperty("wirkung_endet");
  });

  it("walks through the questions and returns to skipped ones", () => {
    expect(naechste({ dosis: "0 mg" }, "dosis")).toBe("konzentration");
    expect(naechste({ dosis: "10 mg" }, "dosis")).toBe("einnahme");
    const luecke = voll("10 mg");
    delete luecke.einnahme;
    expect(naechste(luecke, "tief_abends")).toBe("einnahme");
    expect(naechste(voll("10 mg"), "tief_abends")).toBeNull();
  });

  it("lists missing days, newest first", () => {
    expect(fehlend(t({ eintraege: [{ datum: "2026-12-30", werte: {} }] }))).toEqual(["2026-12-31", "2026-12-29", "2026-12-28"]);
    expect(fehlend(t({ heute: "2026-12-27" }))).toEqual([]);
  });

  it("counts every option per dose, good first", () => {
    const [null_, zehn] = auswertung([
      { datum: "2026-12-28", werte: fertig(voll("0 mg")) ?? {} },
      { datum: "2026-12-29", werte: voll("10 mg", { konzentration: "schlecht" }) },
      { datum: "2026-12-30", werte: voll("10 mg") },
      { datum: "2026-12-31", werte: voll("10 mg") },
    ]);
    expect([null_.dosis, tageText(null_.tage), tageText(zehn.tage)]).toEqual(["0 mg", "1 Tag", "3 Tage"]);
    expect(null_.zeilen.map((z) => z.label)).not.toContain("Einnahme");
    expect(zehn.zeilen.find((z) => z.label === "Konzentration")?.text).toBe("gut\u00a02×, schlecht\u00a01×");
  });
});

describe("tagebuch diagramme", () => {
  const eintraege = [
    { datum: "2026-12-30", werte: fertig(voll("0 mg")) ?? {} },
    { datum: "2027-01-01", werte: voll("10 mg", { stimmung: "schlecht" }) },
    { datum: "2027-01-02", werte: voll("10 mg") },
  ];

  it("counts days per field and dose from bad to good", () => {
    expect(vergleich([])).toEqual([]);
    const v = vergleich(eintraege);
    expect(v.map((x) => x.feld)).toEqual(BEWERTET);
    expect(v.find((x) => x.feld.key === "stimmung")?.zeilen).toEqual([
      { dosis: "0 mg", anzahl: [0, 0, 1] },
      { dosis: "10 mg", anzahl: [1, 0, 1] },
    ]);
    // Ohne Dosis keine Wirkung, also keine leere Zeile
    expect(v.find((x) => x.feld.key === "wirkung_endet")?.zeilen.map((z) => z.dosis)).toEqual(["10 mg"]);
  });

  it("shows every day, starts a new section with each dose and keeps gaps", () => {
    expect(verlauf([])).toEqual([]);
    expect(verlauf(eintraege).map((a) => [a.dosis, a.tage.map((x) => [x.datum, !!x.werte.dosis])])).toEqual([
      ["0 mg", [["2026-12-30", true], ["2026-12-31", false]]],
      ["10 mg", [["2027-01-01", true], ["2027-01-02", true]]],
    ]);
  });
});

describe("tagebuch pdf", () => {
  const eintraege = Array.from({ length: 40 }, (_, i) => ({ datum: `2027-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, "0")}`, werte: voll("10 mg") }));

  it("puts the summary first, then the charts, then every day across pages", () => {
    expect(seiten(t())).toHaveLength(1);
    const s = seiten(t({ eintraege }));
    expect(s).toHaveLength(4);
    expect(s[1]).toContain("Dosisvergleich");
    expect(s[0]).toContain("(10 mg \\(40 Tage\\))");
    for (const e of eintraege) expect(s.slice(2).join("")).toContain(e.datum.split("-").reverse().join("."));
  });

  it("writes one byte per character with correct object offsets", async () => {
    const file = pdf(t({ eintraege }));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const roh = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
    expect(roh).toContain("pünktlich\u00a040×");
    const stellen = [...roh.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    stellen.forEach((s, i) => expect(roh.slice(s).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(roh.slice(Number(/startxref\n(\d+)/.exec(roh)?.[1])).startsWith("xref")).toBe(true);
  });
});
