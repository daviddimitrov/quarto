import { describe, expect, it } from "vitest";

import { eur, monthLabel, monthToClose, parseAmount, percent, shiftMonth, signed, slug } from "./format";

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
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });

  it("slugs names", () => {
    expect(slug("Berufsunfähigkeit")).toBe("berufsunfaehigkeit");
    expect(slug("  Deutschlandticket Person ")).toBe("deutschlandticket-person");
  });
});
