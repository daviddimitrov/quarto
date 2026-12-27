import { describe, expect, it } from "vitest";

import { auswertung, bauchDone, bauchTasks, bauchWechsel, ergebnis, FELDER, guterTag, phaseAm, phaseText, quote, quoteText, sichtbar, zaehlt, type Bauchtagebuch, type Phase } from "./bauchtagebuch";
import { pdf, seiten } from "./bauchtagebuchPdf";
import { fertig, naechste, NICHTS, umgeschaltet, type Eintrag, type Werte } from "./tagebuch";

// Alle Pläne und Einträge hier sind erfunden.
const phase = (von: string, bis: string, art: Phase["art"], lebensmittel = "", hinweis = ""): Phase => ({ von, bis, art, lebensmittel, hinweis });
const PLAN = [
  phase("2027-03-01", "2027-03-04", "normal"),
  phase("2027-03-05", "2027-03-09", "ohne", "Nüsse", "Müsli ohne Nüsse kaufen"),
  phase("2027-03-10", "2027-03-11", "gegenprobe", "nüsse"),
  phase("2027-03-12", "2027-03-13", "info", "", "Ausflug"),
  phase("2027-03-14", "2027-03-15", "normal"),
];
const gut: Werte = { stuhlgang: "1×", form: "geformt", drang: "leicht", blaehungen: "leicht", schmerzen: "leicht", gegessen: NICHTS, krank: "nein" };
const schlecht: Werte = { ...gut, form: "flüssig" };
const e = (datum: string, werte: Werte = gut): Eintrag => ({ datum, werte });
const b = (f: Partial<Bauchtagebuch> = {}): Bauchtagebuch => ({ heute: "2027-03-06", start: "2026-12-28", eintraege: [], aus: false, offen: true, plan: "", phasen: PLAN, wechsel: [], ...f });
const q = (g: number, von: number) => ({ gut: g, von });

describe("questions", () => {
  it("hides form and urge without stool, diet outside of diet phases", () => {
    const keys = (w: Werte, p?: Phase) => sichtbar(w, p).map((f) => f.key);
    expect(keys({}, undefined)).toEqual(["stuhlgang", "form", "drang", "blaehungen", "schmerzen", "gegessen", "krank"]);
    expect(keys({ stuhlgang: "keiner" }, PLAN[0])).toEqual(["stuhlgang", "blaehungen", "schmerzen", "gegessen", "krank"]);
    expect(keys({}, PLAN[1])).toHaveLength(FELDER.length);
    const frage = (p: Phase) => sichtbar({}, p).find((f) => f.key === "diaet")?.frage;
    expect([frage(PLAN[1]), frage(PLAN[2])]).toEqual(["Nüsse weggelassen?", "Bewusst nüsse gehabt?"]);
  });

  it("walks through its own questions and drops hidden answers", () => {
    const w: Werte = { ...gut, stuhlgang: "keiner" };
    expect(naechste(w, "stuhlgang", sichtbar(w, undefined))).toBe("blaehungen");
    expect(fertig(w, sichtbar(w, undefined))).not.toHaveProperty("form");
    expect(fertig(gut, sichtbar(gut, PLAN[1]))).toBeNull();
  });

  it("toggles several answers in a fixed order", () => {
    const f = FELDER.find((x) => x.mehrfach) ?? FELDER[0];
    const gluten = umgeschaltet(f, undefined, "Gluten");
    const beide = umgeschaltet(f, gluten, "Kaffee");
    expect([gluten, beide, umgeschaltet(f, beide, "Gluten"), umgeschaltet(f, gluten, "Gluten"), umgeschaltet(f, NICHTS, "Kaffee")]).toEqual(["Gluten", "Kaffee, Gluten", "Kaffee", NICHTS, "Kaffee"]);
  });
});

describe("today", () => {
  it("names the phase and its day", () => {
    const text = (d: string) => phaseText(phaseAm(PLAN, d), d);
    expect([text("2027-03-01"), text("2027-03-06"), text("2027-03-10"), text("2027-03-13"), text("2027-04-01")]).toEqual(["Normal, Tag 1 von 4", "Ohne Nüsse, Tag 2 von 5", "Gegenprobe nüsse, Tag 1 von 2", "Ausflug, Tag 2 von 2", null]);
    // Über die Zeitumstellung hinweg
    expect(phaseText(phase("2027-03-27", "2027-03-29", "normal"), "2027-03-29")).toBe("Normal, Tag 3 von 3");
  });

  it("shows entry and phase change as open or done", () => {
    const w = { von: "2027-03-10", name: "Ab morgen: Gegenprobe Nüsse", hinweis: "", erledigt: false };
    expect([bauchTasks(null), bauchWechsel(null), bauchDone(null)]).toEqual([[], [], []]);
    expect(bauchTasks(b())[0].tageszeit).toBe("abends");
    expect(bauchWechsel(b({ wechsel: [w] }))[0].tageszeit).toBeUndefined();
    expect(bauchDone(b({ wechsel: [w] }))).toEqual([]);
    const fertigB = b({ offen: false, eintraege: [e("2027-03-06")], wechsel: [{ ...w, erledigt: true }] });
    expect([bauchTasks(fertigB), bauchWechsel(fertigB)]).toEqual([[], []]);
    expect(bauchDone(fertigB).map((d) => d.name)).toEqual([w.name, "Bauchtagebuch"]);
    expect(bauchDone({ ...fertigB, aus: true, wechsel: [] })).toEqual([]);
  });
});

describe("evaluation", () => {
  it("knows a good day", () => {
    expect(guterTag(gut)).toBe(true);
    const fehler: Werte[] = [{ form: "flockig" }, { form: "flüssig" }, { drang: "stark" }, { blaehungen: "stark" }, { schmerzen: "stark" }];
    for (const f of fehler) expect(guterTag({ ...gut, ...f })).toBe(false);
  });

  it("skips ill days, days without stool, broken diets and the first two days without", () => {
    const [normal, ohne, probe] = PLAN;
    expect(zaehlt(e("2027-03-01"), normal)).toBe(true);
    expect(zaehlt(e("2027-03-01", { ...gut, krank: "ja" }), normal)).toBe(false);
    expect(zaehlt(e("2027-03-01", { ...gut, stuhlgang: "keiner" }), normal)).toBe(false);
    // Die Antwort zur Diät zählt nur in „ohne“ und „gegenprobe“, auch wenn sich der Plan geändert hat
    expect(zaehlt(e("2027-03-01", { ...gut, diaet: "nein" }), normal)).toBe(true);
    expect(["2027-03-05", "2027-03-06", "2027-03-07"].map((d) => zaehlt(e(d), ohne))).toEqual([false, false, true]);
    expect(["nein", "teilweise", "ja"].map((diaet) => zaehlt(e("2027-03-10", { ...gut, diaet }), probe))).toEqual([false, true, true]);
  });

  it("rates by share of good days with exactly 30 points as the limit", () => {
    expect(ergebnis(q(5, 10), q(8, 10), q(1, 2))).toBe("Verdacht");
    expect(ergebnis(q(51, 100), q(8, 10), q(1, 2))).toBe("Unklar");
    expect(ergebnis(q(1, 2), q(3, 3), q(2, 2))).toBe("Unklar");
    expect(ergebnis(q(2, 2), q(2, 2), q(2, 2))).toBe("Kein Hinweis");
    expect(ergebnis(q(2, 2), q(0, 2), q(2, 2))).toBe("Kein Hinweis");
    for (const [n, o, g] of [[1, 2, 1], [2, 1, 1], [2, 2, 0]]) expect(ergebnis(q(0, n), q(o, o), q(0, g))).toBe("Zu wenig Daten");
  });

  it("sums all normal phases and groups by food", () => {
    const eintraege = [
      e("2027-03-01"), e("2027-03-02", schlecht), e("2027-03-14", schlecht),
      e("2027-03-05", schlecht), e("2027-03-07"), e("2027-03-08"),
      e("2027-03-10", schlecht), e("2027-03-12"), e("2027-04-01"),
    ];
    expect(auswertung({ eintraege, phasen: PLAN })).toEqual([{ lebensmittel: "Nüsse", normal: q(1, 3), ohne: q(2, 2), gegenprobe: q(0, 1), ergebnis: "Verdacht" }]);
    expect(quoteText(quote(eintraege, [PLAN[3]]))).toBe("1 von 1");
    expect(quoteText(q(0, 0))).toBe("–");
    expect(auswertung({ eintraege, phasen: [] })).toEqual([]);
  });
});

describe("pdf", () => {
  const tage = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10));
  const lang = Array.from({ length: 10 }, (_, i) => phase(tage(60)[i * 6], tage(60)[i * 6 + 5], i % 2 ? "gegenprobe" : "ohne", `Essen ${i >> 1}`, "Ein ziemlich langer Hinweis, der (sicher) nicht in eine einzige Zeile passt 🥜"));

  it("fits nine weeks with ten phases on one page", () => {
    const s = seiten(b({ phasen: lang, eintraege: tage(63).map((d) => e(d, { ...gut, gegessen: "Kaffee, Gluten" })) }));
    expect(s).toHaveLength(1);
    for (const d of tage(63)) expect(s[0]).toContain(`(${d.slice(8)}.${d.slice(5, 7)}.)`);
    expect(s[0]).toContain("(Ka Gl)");
    expect(s[0]).toContain("\\(sicher\\)");
  });

  it("continues on further pages and works without plan or entries", () => {
    const s = seiten(b({ phasen: lang, eintraege: tage(250).map((d) => e(d)) }));
    expect(s.length).toBeGreaterThan(1);
    expect(s.join("").match(/\(\d\d\.\d\d\.\)/g)).toHaveLength(250);
    expect(seiten(b({ phasen: [] }))).toHaveLength(1);
  });

  it("writes only single byte characters", async () => {
    const file = pdf(b({ phasen: lang, eintraege: [e("2027-03-01")] }));
    expect(file.name).toBe("Bauchtagebuch.pdf");
    expect([...seiten(b({ phasen: lang })).join("")].every((c) => c <= "\xff")).toBe(true);
    const roh = Array.from(new Uint8Array(await file.arrayBuffer()), (x) => String.fromCharCode(x)).join("");
    [...roh.matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => expect(roh.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
