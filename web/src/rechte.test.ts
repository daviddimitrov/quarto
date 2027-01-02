import { describe, expect, it } from "vitest";

import { availableAreas, defaultArea, parseArea } from "./area";
import { bereicheFuer, darf, eingeschraenkt } from "./rechte";
import { allowedViews, todoView, viewHash } from "./todo/alle";

const FAMILIE = ["familie"];

describe("Rollen", () => {
  it("ohne Gruppe alles", () => {
    expect(bereicheFuer([])).toBeNull();
    expect(darf("finanzen", [])).toBe(true);
    expect(eingeschraenkt([])).toBe(false);
  });

  it("Familie: Kino, Geschenke, Einkauf, Dinner, Vorrat", () => {
    expect(darf("kino", FAMILIE)).toBe(true);
    expect(darf("dinner", FAMILIE)).toBe(true);
    expect(darf("todo", FAMILIE)).toBe(false);
    expect(darf("vorrat", FAMILIE)).toBe(true);
    expect(darf("finanzen", FAMILIE)).toBe(false);
    expect(eingeschraenkt(FAMILIE)).toBe(true);
  });

  it("unbekannte Gruppe darf nichts", () => {
    expect(darf("kino", ["gast"])).toBe(false);
  });
});

describe("Navigation je Rolle", () => {
  it("Hauptkonto: alle Bereiche, Start in To-Do", () => {
    expect(availableAreas([]).map((a) => a.key)).toEqual(["todo", "einkauf", "finanzen", "freizeit", "kinder"]);
    expect(defaultArea([])).toBe("todo");
    expect(parseArea("#/finanzen", [])).toBe("finanzen");
    expect(parseArea("#/freizeit", [])).toBe("freizeit");
    // Alte Links und Mitteilungen auf #/todo/kino landen in Freizeit
    expect(parseArea("#/todo/kino", [])).toBe("freizeit");
    expect(viewHash("kino", [])).toBe("#/freizeit/kino");
    expect(viewHash("konto", [])).toBe("#/todo/konto");
    expect(todoView("#/freizeit", [])).toBe("dates");
    expect(parseArea(viewHash("kinder", []), [])).toBe("kinder");
    expect(todoView("#/kinder", [])).toBe("kinder");
    // Kinder hat eigene Einstellungen und bleibt dabei im Bereich
    expect(parseArea(viewHash("einstellungen", FAMILIE), FAMILIE)).toBe("kinder");
    expect(todoView("#/kinder/einstellungen", FAMILIE)).toBe("einstellungen");
  });

  it("Familie: Einkauf zuerst und als Start, kein Finanzen", () => {
    const areas = availableAreas(FAMILIE);
    expect(areas.map((a) => a.key)).toEqual(["einkauf", "freizeit", "kinder"]);
    expect(defaultArea(FAMILIE)).toBe("einkauf");
    expect(parseArea("", FAMILIE)).toBe("einkauf");
    expect(parseArea("#/finanzen", FAMILIE)).toBe("einkauf");
    expect(parseArea("#/todo/kino", FAMILIE)).toBe("freizeit");
    expect(parseArea("#/todo", FAMILIE)).toBe("einkauf");
  });

  it("Familie: in Freizeit Date Nights, Retro, Kino & TV, Geschenke, Fitness und Einstellungen", () => {
    expect(viewHash("konto", FAMILIE)).toBe("#/freizeit/konto");
    expect(allowedViews(FAMILIE)).toEqual(["dates", "retro", "kino", "geschenke", "fitness", "kinder", "konto", "einstellungen"]);
    expect(todoView("#/todo", FAMILIE)).toBe("dates");
    expect(todoView("#/todo/aufbruch", FAMILIE)).toBe("dates");
    expect(todoView("#/todo/konto", FAMILIE)).toBe("konto");
    expect(todoView("#/todo", [])).toBe("heute");
  });
});
