import { describe, expect, it } from "vitest";

import { digitsAt } from "./BuecherRueckblick";

describe("digitsAt", () => {
  it("zählt rechte Ziffer zuerst, Trenner und Einheit bleiben", () => {
    expect(digitsAt("12", 0)).toBe("00");
    expect(digitsAt("12", 2)).toBe("02");
    expect(digitsAt("12", 3)).toBe("12");
    expect(digitsAt("4.382", 2)).toBe("0.002");
    expect(digitsAt("4.382", 13)).toBe("0.382");
    expect(digitsAt("1,25 m", 99)).toBe("1,25 m");
    expect(digitsAt("30 cm", 2)).toBe("20 cm");
  });
});
