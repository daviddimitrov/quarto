import { describe, expect, it } from "vitest";

import { publishedText, recommendPrompt, reviewYear, shelves, yearReview } from "./buecher";
import type { Book } from "./types";

const book = (id: string, rating: number | null, year = 2025, status: Book["status"] = "gelesen"): Book => ({ id, title: id, author: "", status, rating, year });
const NOW = new Date("2026-12-13T12:00:00Z").getTime();

describe("Bücher", () => {
  it("sortiert Gelesenes in Regale nach Herzen, Neues zuerst, leere fallen weg", () => {
    const s = shelves([book("a", 3, 2024), book("b", 3, 2026), book("c", 0), book("d", null, 2026, "lese")]);
    expect(s.map((x) => [x.name, x.books.map((b) => b.id)])).toEqual([
      ["Lieblinge", ["b", "a"]],
      ["Abgebrochen", ["c"]],
    ]);
  });

  it("zeigt Erscheinungsdatum für Kommendes und Jahr für Erschienenes", () => {
    expect(publishedText("2027-03-12", NOW)).toBe("erscheint 12. März 2027");
    expect(publishedText("2027", NOW)).toBe("erscheint 2027");
    expect(publishedText("2016-07-26", NOW)).toBe("erschienen 2016");
    expect(publishedText(null, NOW)).toBe("");
  });

  it("Jahresrückblick zählt gelesen, abgebrochen und 3-Herzen-Highlights je Lesejahr", () => {
    const r = yearReview([book("a", 3, 2026), book("b", 1, 2026), book("c", 0, 2026), book("d", 2, 2024), book("e", null, 2026, "lese"), book("f", null, 2026)]);
    expect(r.map((y) => [y.year, y.read, y.aborted, y.highlights.map((b) => b.id)])).toEqual([
      [2026, 2, 1, ["a"]],
      [2024, 1, 0, []],
    ]);
  });

  it("zeigt den Rückblick des Vorjahrs nur im Januar auf der Startseite", () => {
    expect(reviewYear(new Date(2027, 0, 15).getTime())).toBe(2026);
    expect(reviewYear(new Date(2026, 11, 14).getTime())).toBeNull();
  });

  it("Prompt für Claude enthält Skala und alle Bücher mit Autor, Jahr und Wertung", () => {
    const p = recommendPrompt([{ ...book("Dark Matter", 1, 2026), author: "Blake Crouch" }, book("x", 0, 2024), book("y", null, 2026, "lese"), book("z", null, 2026, "merk")]);
    expect(p).toContain("Skala: 3 Herzen = Liebling");
    expect(p).toContain("- Dark Matter – Blake Crouch – 2026 – 1 Herz");
    expect(p).toContain("- x – ? – 2024 – abgebrochen");
    expect(p).toContain("Lese ich gerade:\n- y");
    expect(p).toContain("Merkliste:\n- z");
    const nur = recommendPrompt([{ ...book("a", 2), year: undefined }, book("b", 3), book("c", 1)]);
    expect(nur).toContain("- a – ? – ? – 2 Herzen");
    expect(nur.indexOf("- b")).toBeLessThan(nur.indexOf("- c"));
    expect(nur).not.toContain("Merkliste");
  });
});
