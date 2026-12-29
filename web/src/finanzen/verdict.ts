import type { CheckUpView } from "./api";
import { eur } from "./format";

/** Einordnung des Zwischenstands: Gesamt entscheidet die Farbe, einzelne Budgets werden genannt. */
export function midMonthVerdict(view: CheckUpView): { text: string; warn: boolean } {
  const [life, fun, total] = view.lines;
  const behind = [life, fun].filter((l) => !l.on_track).map((l) => l.name);
  if (!total.on_track) {
    return { text: `Bremsen: max. ${eur(total.per_day, true)} am Tag`, warn: true };
  }
  if (behind.length > 0) {
    return { text: `Im Plan, aber ${behind.join(" und ")} zu schnell`, warn: false };
  }
  return { text: "Im Plan", warn: false };
}
