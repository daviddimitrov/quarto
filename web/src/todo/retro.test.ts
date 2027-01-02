import { describe, expect, it } from "vitest";

import { beantwortet, beide, blaettern, datumText, entwurf, fragen, mitgenommen, pauseText, seiten, tagText, zuDenWuenschen } from "./retro";
import type { RetroAntworten, RetroData, RetroGespraech, RetroRunde } from "./types";

const ohne: RetroAntworten = {
  naehe: 4,
  worte: ["müde"],
  dahinter: "",
  danke: [{ was: "Tee", zeigt: "Du siehst mich" }],
  moment: "See",
  gelungen: "Umzug",
  herz: { nichts: true, situation: "", gefuehle: [], brauche: "", blick: "", anteil: "" },
  wunsch: "Frühstück",
};
const mit: RetroAntworten = { ...ohne, herz: { nichts: false, situation: "Abends", gefuehle: ["allein"], brauche: "Zeit", blick: "Beide müde", anteil: "" }, wunsch: "Tanzen" };
const stand: RetroGespraech = { seite: 0, pause: 0, schritte: ["", ""], wuensche: ["", ""], verschoben: [false, false] };
const runde = (a: RetroAntworten | null, b: RetroAntworten | null, nr = 1): RetroRunde => ({
  nr,
  bereit: true,
  personen: [
    { name: "David", ich: true, fertig: true, antworten: a },
    { name: "Judith", ich: false, fertig: true, antworten: b },
  ],
  gespraech: stand,
});
const daten = (r: RetroRunde, frueher: RetroData["frueher"] = []): RetroData => ({ wochen: 4, naechste: null, runde: r, frueher });
const letzte = (verschoben: boolean[]) => ({ nr: 1, datum: "2027-01-10", personen: [{ name: "David", antworten: mit }, { name: "Judith", antworten: ohne }], gespraech: { ...stand, verschoben } });

describe("Still ausfüllen", () => {
  it("ohne Thema fallen zwei Seiten weg", () => {
    expect(fragen(ohne)).toEqual(["naehe", "danke", "schoen", "herz", "wunsch"]);
    expect(fragen(mit)).toHaveLength(7);
  });

  it("Pflichtfelder je Seite, Freiwilliges darf fehlen", () => {
    for (const a of [ohne, mit]) expect(fragen(a).every((f) => beantwortet(f, a))).toBe(true);
    const leer = entwurf(daten(runde(null, null)));
    expect(fragen(leer).some((f) => beantwortet(f, leer))).toBe(false);
    expect(beantwortet("danke", { ...ohne, danke: [...ohne.danke, { was: "Kuchen", zeigt: " " }] })).toBe(false);
  });

  it("Entwurf geht vor, sonst liegt nur ein verschobenes Thema bereit", () => {
    expect(entwurf(daten(runde(ohne, null)))).toBe(ohne);
    expect(entwurf(daten(runde(null, null), [letzte([true, false])]))).toMatchObject({ naehe: 0, herz: mit.herz });
    expect(entwurf(daten(runde(null, null), [letzte([false, true])])).herz.situation).toBe("");
  });
});

describe("Gemeinsam durchgehen", () => {
  const kurz = (alle: ReturnType<typeof seiten>) => alle.map((s) => (s.art === "titel" ? `# ${s.text}` : s.art === "text" ? `${s.oben}: ${s.text}` : s.art + ("wer" in s ? s.wer : "")));

  it("vor jeder Kategorie ein Titel, dann erst Judith, dann David, je Seite eine Sache", () => {
    expect(kurz(seiten(runde(ohne, mit)))).toEqual([
      "# Wie geht es euch?", "naehe1", "Judiths Monat: müde", "naehe0", "Davids Monat: müde",
      "# Danke", "Judith sagt Danke: Tee", "Judith sieht darin: Du siehst mich", "David sagt Danke: Tee", "David sieht darin: Du siehst mich",
      "# Schönste Momente", "Judiths schönster Moment: See", "Davids schönster Moment: See",
      "# Das lief gut", "Gut hinbekommen, findet Judith: Umzug", "Gut hinbekommen, findet David: Umzug",
      "# Auf dem Herzen", "atemzug", "Judiths Thema: Abends", "Judith fühlt sich dabei: allein", "Judith braucht: Zeit", "Jemand, der euch beide mag, sieht: Beide müde",
      "David wiederholt: „Ich habe gehört, dass du …“", "Judith ergänzt: Was fehlt noch, damit es stimmt?", "David sagt: „Ich kann verstehen, dass …“", "vorsatz1",
      "# Wünsche", "Judith wünscht sich: Tanzen", "antwort1", "David wünscht sich: Frühstück", "antwort0",
      "Erst Judith, dann David: „Ich gehe jetzt mit dem Gefühl …“", "schluss",
    ]);
  });

  it("ohne Thema eine leichte Frage, ab dem zweiten Mal vorn der Rückblick", () => {
    const frueher = letzte([false, false]);
    const alle = kurz(seiten(runde(ohne, ohne), { ...frueher, gespraech: { ...frueher.gespraech, schritte: ["Erst reden", ""] } }));
    expect(alle.slice(0, 5)).toEqual(["# Letztes Mal", "Euer Vorsatz: Erst reden", "Judiths Wunsch: Frühstück", "Davids Wunsch: Tanzen", "# Wie geht es euch?"]);
    expect(alle).toContain("Diesmal liegt niemandem etwas auf dem Herzen: Was hat es euch leicht gemacht?");
    expect(alle).not.toContain("atemzug");
  });

  it("freiwilliger Anteil und was dahintersteckt", () => {
    const alle = seiten(runde(ohne, { ...mit, dahinter: "Viel los", herz: { ...mit.herz, anteil: "Handy" } }));
    expect(kurz(alle)).toContain("Judiths Anteil: Handy");
    expect(alle.flatMap((s) => (s.art === "text" && s.oben.endsWith("Monat") ? [s.unten] : []))).toEqual(["Viel los", "Was steckt dahinter?"]);
  });

  it("Direkt zu den Wünschen verschiebt nur, was noch offen ist", () => {
    const alle = seiten(runde(mit, mit));
    const zweites = alle.findIndex((s) => s.thema === 0) + 3;
    const g = zuDenWuenschen(alle, { ...stand, seite: zweites, pause: 5 });
    expect(g).toMatchObject({ pause: 0, verschoben: [true, false] });
    expect(alle[g.seite]).toMatchObject({ art: "titel", text: "Wünsche" });
    expect(zuDenWuenschen(alle, { ...stand, seite: alle.findIndex((s) => s.thema === 1) }).verschoben).toEqual([true, true]);
    // Zurück überspringt das verschobene Thema
    expect(alle[blaettern(alle, g.seite, -1, g.verschoben)]).toMatchObject({ art: "vorsatz", wer: 1 });
    expect([blaettern(alle, 0, -1, g.verschoben), blaettern(alle, alle.length - 1, 1, g.verschoben)]).toEqual([0, alle.length - 1]);
  });

  it("Mitnehmen und Texte", () => {
    const r = runde(ohne, mit);
    expect(mitgenommen(r.personen, { ...stand, schritte: ["", "Erst reden"], wuensche: ["ja", ""] })).toEqual([
      { titel: "Euer Vorsatz", text: "Erst reden" },
      { titel: "Wunsch von David", text: "Frühstück", antwort: "Ja, gern" },
      { titel: "Wunsch von Judith", text: "Tanzen", antwort: undefined },
    ]);
    expect(beide(r)).toBe("David und Judith");
    expect([tagText("2027-01-10"), datumText("2027-01-10")]).toEqual(["10. Januar", "10. Januar 2027"]);
    expect([pauseText(60_000, 0), pauseText(61_000, 0)]).toEqual(["Noch 1 Minute", "Noch 2 Minuten"]);
  });
});
