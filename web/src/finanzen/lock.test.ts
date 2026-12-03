import { beforeEach, describe, expect, it } from "vitest";

import { LOCK_AFTER_MS, isLocked, markSeen } from "./lock";

describe("Finanzen-Sperre", () => {
  beforeEach(() => markSeen(1_000_000));

  it("ist ohne eingeschaltete Sperre nie gesperrt", () => {
    expect(isLocked(1_000_000 + LOCK_AFTER_MS * 10, false)).toBe(false);
  });

  it("bleibt offen, solange man gerade erst in Finanzen war", () => {
    expect(isLocked(1_000_000 + LOCK_AFTER_MS, true)).toBe(false);
  });

  it("sperrt nach mehr als fünf Minuten Pause", () => {
    expect(isLocked(1_000_000 + LOCK_AFTER_MS + 1, true)).toBe(true);
  });

  it("ist beim ersten Öffnen gesperrt", () => {
    markSeen(0);
    expect(isLocked(Date.now(), true)).toBe(true);
  });
});
