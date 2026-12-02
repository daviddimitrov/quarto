import { describe, expect, it } from "vitest";

import { compact, nearestIndex, niceTicks, shortMonth, stack, trend, yearBars } from "./charts";

describe("charts", () => {
  it("stacks with carry-forward and clamps negatives", () => {
    const rows = stack(
      [
        { month: "2026-02", balances: { a: 5 } },
        { month: "2026-01", balances: { a: 10, b: 3 } },
        { month: "2026-03", balances: { a: -1, b: 4 } },
      ],
      ["a", "b"],
    );
    expect(rows.map((r) => r.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(rows[1].bands).toEqual({ a: [0, 5], b: [5, 8] });
    expect(rows[2].values.a).toBe(0);
    expect(rows[2].total).toBe(4);
  });

  it("builds nice ticks", () => {
    expect(niceTicks(0)).toEqual([0]);
    expect(niceTicks(95000)).toEqual([0, 25000, 50000, 75000, 100000]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
  });

  it("formats labels", () => {
    expect(shortMonth("2026-03")).toBe("Mär 26");
    expect(compact(950)).toBe("950");
    expect(compact(1500)).toBe("1,5 k");
    expect(compact(84321)).toBe("84 k");
  });

  it("finds nearest point and trend", () => {
    expect(nearestIndex(12, [0, 10, 20])).toBe(1);
    expect(trend([1])).toBeNull();
    expect(trend([1, 2, 3])).toEqual([1, 3]);
  });

  it("scales year bars", () => {
    expect(yearBars("2026", []).every((b) => b.value === null)).toBe(true);
    const bars = yearBars("2026", [{ month: "2026-01", bilanz: 200 }, { month: "2026-12", bilanz: -100 }]);
    expect(bars).toHaveLength(12);
    expect(bars[0]).toEqual({ month: "2026-01", label: "J", value: 200, share: 1 });
    expect(bars[11]).toEqual({ month: "2026-12", label: "D", value: -100, share: 0.5 });
    expect(bars[5].value).toBeNull();
  });
});
