import { describe, expect, it } from "vitest";

import { bestellText } from "./Bestellungen";

const b = { id: "1", shop: "Zalando", betrag: 89.95, bis: "2027-01-28", geschaetzt: false };

describe("bestellText", () => {
  it("shows amount and return date, marks estimates", () => {
    expect(bestellText(b).replace(/\s/g, " ")).toBe("89,95 € · Rückgabe bis 28. Januar");
    expect(bestellText({ ...b, betrag: null, geschaetzt: true })).toBe("Rückgabe bis ca. 28. Januar");
  });
});
