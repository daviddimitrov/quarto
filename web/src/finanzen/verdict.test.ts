import { describe, expect, it } from "vitest";

import { spendingVerdict } from "./steps/Abschluss";

describe("spendingVerdict", () => {
  it("rates the month by balance against budget", () => {
    expect(spendingVerdict(300, 2745).text).toMatch(/gespart/);
    expect(spendingVerdict(-28, 2745)).toEqual({ text: "Rund um die Budgetgrenze, alles okay.", warn: false });
    expect(spendingVerdict(40, 2745).text).toMatch(/alles okay/);
    expect(spendingVerdict(-178, 2745)).toEqual({ text: "Leicht über Budget, nächsten Monat bitte sparsamer.", warn: true });
    expect(spendingVerdict(-398, 2745).text).toMatch(/weit über Budget/);
    expect(spendingVerdict(0, 0).text).toMatch(/alles okay/);
  });
});

import { midMonthVerdict } from "./verdict";
import type { CheckUpView } from "./api";

const line = (name: string, on_track: boolean, share_left = 0.6, per_day = 50) => ({ name, budget: 1000, rest: 600, per_day, share_left, on_track });
const view = (life: boolean, fun: boolean, total: boolean): CheckUpView => ({
  month: "2026-12", date: "2026-12-15", days_left: 17, month_share_left: 0.55,
  lines: [line("LIFE", life), line("FUN", fun), line("Total", total, 0.6, 65)],
});

describe("midMonthVerdict", () => {
  it("rates the running month", () => {
    const text = (v: CheckUpView) => midMonthVerdict(v).text.replace(/\u00a0/g, " ");
    expect(text(view(true, true, true))).toBe("Im Plan: 60 % vom Budget übrig bei 55 % vom Monat.");
    expect(midMonthVerdict(view(true, true, true)).warn).toBe(false);
    expect(midMonthVerdict(view(true, false, true)).text).toBe("Insgesamt im Plan, aber FUN wird schneller ausgegeben als geplant.");
    expect(text(view(false, false, false))).toBe("Bremsen: höchstens 65 € pro Tag bis Monatsende.");
    expect(midMonthVerdict(view(false, false, false)).warn).toBe(true);
  });
});
