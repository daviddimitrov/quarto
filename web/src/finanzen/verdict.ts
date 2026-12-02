import type { CheckUpView } from "./api";
import { eur, percent } from "./format";

/** Einordnung des Zwischenstands: Gesamt entscheidet die Farbe, einzelne Budgets werden genannt. */
export function midMonthVerdict(view: CheckUpView): { text: string; warn: boolean } {
  const [life, fun, total] = view.lines;
  const behind = [life, fun].filter((l) => !l.on_track).map((l) => l.name);
  if (!total.on_track) {
    return { text: `Bremsen: höchstens ${eur(total.per_day, true)} pro Tag bis Monatsende.`, warn: true };
  }
  if (behind.length > 0) {
    return { text: `Insgesamt im Plan, aber ${behind.join(" und ")} wird schneller ausgegeben als geplant.`, warn: false };
  }
  return {
    text: `Im Plan: ${percent(total.share_left)} vom Budget übrig bei ${percent(view.month_share_left)} vom Monat.`,
    warn: false,
  };
}
