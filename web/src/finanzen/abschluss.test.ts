import { describe, expect, it } from "vitest";

import { abschluesse } from "./steps/Abschluss";

const alle = Object.fromEntries(
  ["budgets_eintragen", "ueberweisen", "spareinlagen", "vertraege", "budgets_kalkulieren", "etf", "entgelt", "delta_log", "check_up"].map((k) => [k, true]),
);

describe("abschluesse", () => {
  const months = {
    "2026-07": { month: "2026-07", balances: { giro: 1 } },
    "2026-08": { month: "2026-08", life_spent: 1, fun_spent: 0 },
    "2026-09": { month: "2026-09", life_spent: 1, fun_spent: 1, steps: alle },
    "2026-10": { month: "2026-10", life_spent: 1, fun_spent: 1 },
    "2026-11": { month: "2026-11", life_spent: 1, fun_spent: 1, steps: { budgets_eintragen: true } },
    "2026-12": { month: "2026-12", steps: {} },
  };

  it("lists newest first without gaps and marks what is done", () => {
    expect(abschluesse(months, new Date(2026, 11, 29))).toEqual([
      { month: "2026-11", done: 1, fertig: false },
      { month: "2026-10", done: 0, fertig: false },
      { month: "2026-09", done: 9, fertig: true },
      { month: "2026-08", done: 0, fertig: true },
    ]);
  });

  it("adds December on the first of January", () => {
    expect(abschluesse(months, new Date(2027, 0, 1))[0]).toEqual({ month: "2026-12", done: 0, fertig: false });
    expect(abschluesse({}, new Date(2027, 0, 1))).toHaveLength(1);
  });
});
