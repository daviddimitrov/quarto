import { describe, expect, it } from "vitest";

import type { Debt } from "./api";
import { abgezahlt } from "./steps/DebtsTab";

const leo: Debt = { id: "leo", person: "Leo", amount: 65, direction: "owed_to_us" };

describe("abgezahlt", () => {
  it("keeps the rest open after a partial payment", () => {
    const einmal = abgezahlt(leo, 20.1);
    expect(einmal).toEqual({ ...leo, amount: 44.9, paid: 20.1 });
    expect(abgezahlt(einmal, 4.9)).toEqual({ ...leo, amount: 40, paid: 25 });
  });

  it("settles when everything or more is paid", () => {
    expect(abgezahlt(leo, 65)).toEqual({ ...leo, settled: true });
    expect(abgezahlt(leo, 70)).toEqual({ ...leo, settled: true });
  });
});
