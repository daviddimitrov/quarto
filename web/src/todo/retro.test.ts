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
  it("führt der Reihe nach, wer beginnt, wechselt", () => {
    const alle = seiten(runde(ohne, mit));
    expect(alle.map((s) => s.art + ("wer" in s ? s.wer : ""))).toEqual([
      "naehe", "danke0", "danke1", "moment1", "moment0", "gelungen",
      "atemzug", "vorlesen1", "gehoert1", "ergaenzen1", "verstehen1", "schritt1",
      "wunsch1", "wunsch0", "mitnehmen", "gefuehl", "ausatmen", "schluss",
    ]);
    expect(seiten(runde(ohne, mit, 2)).find((s) => s.art === "danke")).toMatchObject({ wer: 1 });
  });

  it("ohne Thema eine leichte Frage, ab dem zweiten Mal vorn der Rückblick", () => {
    const arten = seiten(runde(ohne, ohne), letzte([false, false])).map((s) => s.art);
    expect(arten[0]).toBe("rueckblick");
    expect(arten).toContain("leicht");
    expect(arten).not.toContain("vorlesen");
  });

  it("Direkt zu den Wünschen verschiebt nur, was noch offen ist", () => {
    const alle = seiten(runde(mit, mit));
    const zweites = alle.findIndex((s) => s.art === "gehoert" && s.wer === 1);
    const g = zuDenWuenschen(alle, { ...stand, seite: zweites, pause: 5 });
    expect(g).toMatchObject({ pause: 0, verschoben: [false, true] });
    expect(alle[g.seite].art).toBe("wunsch");
    expect(zuDenWuenschen(alle, { ...stand, seite: alle.findIndex((s) => s.art === "vorlesen") }).verschoben).toEqual([true, true]);
    // Zurück überspringt das verschobene Thema
    expect(alle[blaettern(alle, g.seite, -1, g.verschoben)]).toMatchObject({ art: "schritt", wer: 0 });
    expect([blaettern(alle, 0, -1, g.verschoben), blaettern(alle, alle.length - 1, 1, g.verschoben)]).toEqual([0, alle.length - 1]);
  });

  it("Mitnehmen und Texte", () => {
    const r = runde(ohne, mit);
    expect(mitgenommen(r.personen, { ...stand, schritte: ["", "Erst reden"], wuensche: ["ja", ""] })).toEqual([
      { titel: "Euer Schritt", text: "Erst reden" },
      { titel: "Wunsch von David", text: "Frühstück", antwort: "Ja, gern" },
      { titel: "Wunsch von Judith", text: "Tanzen", antwort: undefined },
    ]);
    expect(beide(r)).toBe("David und Judith");
    expect([tagText("2027-01-10"), datumText("2027-01-10")]).toEqual(["10. Januar", "10. Januar 2027"]);
    expect([pauseText(60_000, 0), pauseText(61_000, 0)]).toEqual(["Noch 1 Minute", "Noch 2 Minuten"]);
  });
});
