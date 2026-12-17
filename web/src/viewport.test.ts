import { describe, expect, it } from "vitest";

import { viewportStuck } from "./viewport";

describe("viewportStuck", () => {
  it("erkennt die zu kurze Ansicht nur als Home-Bildschirm-App", () => {
    expect(viewportStuck(true, 873, 932, 430, true)).toBe(true);
    expect(viewportStuck(true, 932, 932, 430, true)).toBe(false);
    expect(viewportStuck(false, 800, 932, 430, true)).toBe(false);
    expect(viewportStuck(true, 430, 932, 430, false)).toBe(false);
  });
});
