import { afterEach, describe, expect, it, vi } from "vitest";

import { reducedMotion, withTransition } from "./motion";

function setup({ reduce = false, transitions = true, visible = true } = {}) {
  const start = vi.fn((cb: () => void) => cb());
  vi.stubGlobal("window", { matchMedia: () => ({ matches: reduce }) });
  vi.stubGlobal("document", { visibilityState: visible ? "visible" : "hidden", ...(transitions ? { startViewTransition: start } : {}) });
  return start;
}

describe("withTransition", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("nutzt View Transitions, wenn vorhanden", () => {
    const start = setup();
    const update = vi.fn();
    withTransition(update);
    expect(start).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledOnce();
  });

  it("ändert sofort ohne Unterstützung, bei „Bewegung reduzieren“ oder im Hintergrund", () => {
    for (const opts of [{ transitions: false }, { reduce: true }, { visible: false }]) {
      const start = setup(opts);
      const update = vi.fn();
      withTransition(update);
      expect(update).toHaveBeenCalledOnce();
      expect(start).not.toHaveBeenCalled();
    }
  });

  it("erkennt „Bewegung reduzieren“, auch ohne matchMedia", () => {
    setup({ reduce: true });
    expect(reducedMotion()).toBe(true);
    vi.stubGlobal("window", {});
    expect(reducedMotion()).toBe(false);
  });
});
