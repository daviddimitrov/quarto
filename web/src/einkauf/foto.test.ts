import { describe, expect, it } from "vitest";

import { costLabel } from "./dinner";
import { base64Of, fitSize, MAX_EDGE } from "./foto";

describe("Foto für den Rezept-Import", () => {
  it("verkleinert auf die längste Kante", () => {
    expect(fitSize(4032, 3024)).toEqual({ width: MAX_EDGE, height: 1176 });
    expect(fitSize(3024, 4032)).toEqual({ width: 1176, height: MAX_EDGE });
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitSize(10000, 1)).toEqual({ width: MAX_EDGE, height: 1 });
  });

  it("nimmt nur die Daten aus der Data-URL", () => {
    expect(base64Of("data:image/jpeg;base64,aGFsbG8=")).toBe("aGFsbG8=");
  });
});

describe("Kosten", () => {
  it("zeigt Cent", () => {
    expect(costLabel(null)).toBeNull();
    expect(costLabel(0.0004)).toBe("0,04 Cent");
    expect(costLabel(0.0123)).toBe("1,23 Cent");
  });
});
