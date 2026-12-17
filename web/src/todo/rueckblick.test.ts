import { describe, expect, it } from "vitest";

import { countMs } from "./BuecherRueckblick";

describe("countMs", () => {
  it("kleine Zahlen gemächlich, große kaum länger, gedeckelt", () => {
    expect(countMs(1)).toBe(450);
    expect(countMs(10)).toBe(1000);
    expect(countMs(4000)).toBe(2200);
    expect(countMs(1_000_000)).toBe(2200);
  });
});
