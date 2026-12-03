/** Weiche Übergänge mit der View Transitions API (Safari ab 18). Ohne Unterstützung oder mit
 *  „Bewegung reduzieren“ wird die Änderung einfach sofort gemacht. */

export function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function withTransition(update: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || reducedMotion() || document.visibilityState !== "visible") {
    update();
    return;
  }
  doc.startViewTransition(update);
}
