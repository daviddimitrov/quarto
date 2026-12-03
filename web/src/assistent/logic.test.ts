import { describe, expect, it } from "vitest";

import type { State } from "../einkauf/api";
import type { Task } from "../todo/types";
import { budgetText, buildKontext, quickInput, schritte, type Aktion } from "./logic";

const task = (id: string, name: string, extra: Partial<Task> = {}): Task => ({ id, name, ...extra });

const einkauf: State = {
  units: [],
  list: [{ key: "milch|l", name: "Milch", unit: "l", qty: 2, done: false, ids: ["a", "b"], origins: [], editable: false }],
  staples: [{ id: "s1", list: "haushalt", name: "Klopapier", open: false }],
  recipes: [{ id: "r1", name: "Lasagne", ingredients: [] }],
  meals: [],
  suggestions: [{ name: "Milch", unit: "l" }],
};

describe("buildKontext", () => {
  it("nimmt nur IDs, Namen und ein paar Angaben", () => {
    const k = buildKontext(
      { today: [task("t1", "Küche", { notiz: "geheim" })], long: [task("t2", "Steuer", { deadline: "2026-12-10" }), task("t3", "Brief")], evergreens: [task("e1", "Einkaufen")] },
      einkauf,
    );
    expect(k.aufgaben).toEqual({
      heute: [{ id: "t1", name: "Küche" }],
      einmalig: [
        { id: "t2", name: "Steuer", deadline: "2026-12-10" },
        { id: "t3", name: "Brief", deadline: "" },
      ],
      evergreens: [{ id: "e1", name: "Einkaufen" }],
    });
    expect(k.einkauf).toEqual({
      liste: [{ id: "milch|l", name: "Milch", menge: 2, einheit: "l", erledigt: false }],
      vorrat: [{ id: "s1", name: "Klopapier", offen: false }],
      rezepte: [{ id: "r1", name: "Lasagne" }],
      katalog: ["Milch"],
    });
  });

  it("ohne Einkauf (kein Netz) bleibt der Teil leer", () => {
    expect(buildKontext({ today: [], long: [], evergreens: [] }, null).einkauf).toEqual({});
  });
});

describe("quickInput", () => {
  it("baut die Schnelleingabe mit Deadline und Arbeit", () => {
    expect(quickInput({ name: "Müll, raus", deadline: "2026-12-04", arbeit: false })).toBe("Müll  raus bis 4.12.2026");
    expect(quickInput({ name: "Folien", deadline: null, arbeit: true })).toBe("a: Folien");
    expect(quickInput({ name: "X", deadline: "kaputt", arbeit: false })).toBe("X");
  });
});

describe("schritte", () => {
  it("sortiert die Aktionen nach To-Do und Einkauf", () => {
    const aktionen: Aktion[] = [
      { typ: "aufgabe_neu", name: "Steuer", deadline: null, arbeit: false, text: "" },
      { typ: "aufgabe_erledigt", ref: "t1", liste: "heute", text: "" },
      { typ: "aufgabe_erledigt", ref: "t2", liste: "einmalig", text: "" },
      { typ: "aufgabe_morgen", ref: "t3", liste: "heute", text: "" },
      { typ: "aufgabe_naechste_woche", ref: "t4", liste: "heute", text: "" },
      { typ: "aufgabe_heute", ref: "e1", liste: "evergreens", text: "" },
      { typ: "aufgabe_heute", ref: "t5", liste: "einmalig", text: "" },
      { typ: "einkauf_neu", name: "Brot", menge: null, einheit: "", text: "" },
      { typ: "rezept_einplanen", ref: "r1", text: "" },
    ];
    const s = schritte(aktionen);
    expect(s.neu).toEqual(["Steuer"]);
    expect(s.evergreens).toEqual(["e1"]);
    expect(s.run).toEqual([
      ["done", ["t1", "t2"]],
      ["tomorrow", ["t3"]],
      ["next-week", ["t4"]],
      ["to-today", ["t5"]],
    ]);
    expect(s.einkauf.map((a) => a.typ)).toEqual(["einkauf_neu", "rezept_einplanen"]);
  });
});

describe("budgetText", () => {
  it("zeigt Verbrauch und Grenze", () => {
    expect(budgetText({ verbraucht: 0.0123, grenze: 1 })).toBe("0,01 $ von 1,00 $ diesen Monat");
  });
});
