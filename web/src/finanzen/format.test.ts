import { describe, expect, it } from "vitest";

import { eur, monthLabel, monthShort, setShortAmounts, monthToClose, parseAmount, percent, shiftMonth, signed, slug } from "./format";

const plain = (s: string) => s.replace(/\u00a0/g, " ");

describe("format", () => {
  it("formats euros", () => {
    expect(plain(eur(1234.5))).toBe("1.234,50 €");
    expect(plain(eur(1234.5, true))).toBe("1.235 €");
    expect(eur(null)).toBe("–");
    expect(eur(Number.NaN)).toBe("–");
  });

  it("signs deltas", () => {
    expect(plain(signed(56))).toBe("+56 €");
    expect(plain(signed(-1092))).toBe("-1.092 €");
    expect(signed(undefined)).toBe("–");
  });

  it("formats percent", () => {
    expect(percent(0.8)).toBe("80 %");
  });

  it("labels and shifts months", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(monthShort("2026-11")).toBe("Nov. 2026");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });

  it("closes the previous month", () => {
    expect(monthToClose(new Date(2026, 11, 1))).toBe("2026-11");
    expect(monthToClose(new Date(2027, 0, 3))).toBe("2026-12");
  });

  it("parses German amounts", () => {
    expect(parseAmount("1.354")).toBe(1354);
    expect(parseAmount("8.99")).toBe(8.99);
    expect(parseAmount("1.354,50")).toBe(1354.5);
    expect(parseAmount("14,99 €")).toBe(14.99);
    expect(parseAmount("1354")).toBe(1354);
    expect(parseAmount("-35")).toBe(-35);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });

  it("slugs names", () => {
    expect(slug("Berufsunfähigkeit")).toBe("berufsunfaehigkeit");
    expect(slug("  Deutschlandticket Person ")).toBe("deutschlandticket-person");
  });
});

describe("kurze Beträge", () => {
  it("kürzt ab 1.000 € auf Tausender mit einer Nachkommastelle, kleine bleiben genau", () => {
    const plain = (s: string) => s.replace(/\s/g, " ");
    setShortAmounts(true);
    try {
      expect(plain(eur(68450))).toBe("68,5 k €");
      expect(plain(eur(-1240, true))).toBe("-1,2 k €");
      expect(plain(signed(1000))).toBe("+1 k €");
      expect(plain(eur(999.5))).toBe("999,50 €");
      expect(eur(null)).toBe("–");
    } finally {
      setShortAmounts(false);
    }
    expect(plain(eur(68450, true))).toBe("68.450 €");
  });
});
