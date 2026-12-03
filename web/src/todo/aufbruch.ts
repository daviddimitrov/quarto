/**
 * Aufbruch: Plan für einen frühen Termin. Ankunft eingeben, dann rückwärts Schritte davor setzen.
 * Ein Schritt hat entweder eine Dauer (Start = nächster Start minus Dauer) oder eine feste Startzeit
 * wie die Bahn (Dauer dann optional). Übernommen aus todo/frontend/js/main.js.
 */

import { addDays, isoDate, startOfToday } from "./dates";
import type { AufbruchData, AufbruchPlan, AufbruchStep } from "./types";

export const AB_DURATIONS = [5, 10, 15, 20, 30, 45, 60];

export function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function fromMin(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Startzeiten neu berechnen, von hinten nach vorn. */
export function recompute(plan: AufbruchPlan): AufbruchPlan {
  const steps = plan.steps.map((s) => ({ ...s }));
  let next = toMin(plan.arrival);
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (!s.fixed) s.start = fromMin(next - (s.minutes ?? 0));
    next = toMin(s.start);
  }
  return { ...plan, steps };
}

/** Chips „Was kommt davor?“: übliche Vorgänger des frühesten Schritts zuerst, schon geplante fallen weg. */
export function chipNames(data: AufbruchData): string[] {
  const plan = data.plan;
  if (!plan) return [];
  const earliest = plan.steps[0]?.name ?? "Ankunft";
  const used = new Set(plan.steps.map((s) => s.name.toLowerCase()));
  const usual = data.before[earliest] ?? [];
  const rank = (n: string) => (usual.includes(n) ? usual.indexOf(n) : 99);
  return data.steps
    .map((s) => s.name)
    .filter((n) => !used.has(n.toLowerCase()))
    .sort((a, b) => rank(a) - rank(b));
}

/** Nach „Aufstehen“ fragt der Plan nicht weiter. */
export const planComplete = (plan: AufbruchPlan) => plan.steps[0]?.name === "Aufstehen";

export interface TimelineRow {
  kind: "step" | "arrival";
  index: number;
  name: string;
  start: string;
  dur: string;
  next: boolean;
  past: boolean;
  /** Lücke (positiv) oder Überschneidung (negativ) bis zum nächsten Schritt. */
  gap: number;
}

export function timeline(plan: AufbruchPlan, todayIso: string, nowMin: number): TimelineRow[] {
  const chain: (AufbruchStep & { arrival?: boolean })[] = [...plan.steps, { name: "Ankunft", start: plan.arrival, arrival: true }];
  const isToday = plan.date === todayIso;
  const nextIdx = isToday ? chain.findIndex((s) => toMin(s.start) >= nowMin) : -1;
  return chain.map((s, i) => {
    let gap = 0;
    if (!s.arrival) {
      const following = toMin(chain[i + 1].start);
      const end = toMin(s.start) + (s.fixed && !s.minutes ? following - toMin(s.start) : (s.minutes ?? 0));
      gap = following - end;
    }
    let dur = "";
    if (!s.arrival && s.fixed) dur = s.minutes ? `fest · ${s.minutes} min` : "fest";
    else if (!s.arrival && s.minutes) dur = `${s.minutes} min`;
    return {
      kind: s.arrival ? "arrival" : "step",
      index: i,
      name: s.name,
      start: s.start,
      dur,
      next: i === nextIdx,
      past: isToday && (nextIdx < 0 || i < nextIdx),
      gap,
    };
  });
}

export function gapText(gap: number): string | null {
  if (gap > 0) return `${gap} min frei`;
  if (gap < 0) return `${-gap} min zu knapp`;
  return null;
}

/** Schritt im Bearbeiten: Name, Modus, Dauer, feste Startzeit. index null = neu. */
export interface StepEdit {
  index: number | null;
  name: string;
  mode: "dur" | "fixed";
  minutes: number | null;
  fixedTime: string;
}

/** Bearbeiten-Vorlage für einen Chip (bekannter Schritt) oder „Neu“. */
export function editFromTemplate(data: AufbruchData, name: string | null): StepEdit {
  const tpl = name ? data.steps.find((s) => s.name === name) : undefined;
  return {
    index: null,
    name: tpl?.name ?? "",
    mode: tpl?.fixed ? "fixed" : "dur",
    minutes: tpl ? (tpl.minutes ?? null) : 10,
    fixedTime: "",
  };
}

export function editFromStep(plan: AufbruchPlan, index: number): StepEdit {
  const s = plan.steps[index];
  return { index, name: s.name, mode: s.fixed ? "fixed" : "dur", minutes: s.minutes ?? null, fixedTime: s.fixed ? s.start : "" };
}

export function durationOptions(minutes: number | null): number[] {
  return !minutes || AB_DURATIONS.includes(minutes) ? AB_DURATIONS : [...AB_DURATIONS, minutes].sort((a, b) => a - b);
}

/** Dauer antippen. Bei fester Startzeit ist sie optional: nochmal tippen hebt sie auf. */
export function pickDuration(edit: StepEdit, min: number): StepEdit {
  return { ...edit, minutes: edit.mode === "fixed" && edit.minutes === min ? null : min };
}

/** Schritt übernehmen. Null, wenn etwas fehlt (Name, bei fester Startzeit die Uhrzeit). Neue Namen landen gleich in der Vorlage. */
export function applyStep(data: AufbruchData, edit: StepEdit): AufbruchData | null {
  const plan = data.plan;
  const name = edit.name.trim();
  const fixed = edit.mode === "fixed";
  if (!plan || !name || (fixed && !edit.fixedTime)) return null;
  const step: AufbruchStep = { name, fixed, start: fixed ? edit.fixedTime : "00:00" };
  if (!fixed || edit.minutes) step.minutes = edit.minutes ?? 0;
  const steps = [...plan.steps];
  if (edit.index == null) steps.unshift(step);
  else steps[edit.index] = step;
  const known = data.steps.some((s) => s.name.toLowerCase() === name.toLowerCase());
  return {
    ...data,
    plan: recompute({ ...plan, steps }),
    steps: known ? data.steps : [...data.steps, { name, minutes: step.minutes ?? 0, fixed }],
  };
}

export function removeStep(data: AufbruchData, index: number): AufbruchData {
  if (!data.plan) return data;
  return { ...data, plan: recompute({ ...data.plan, steps: data.plan.steps.filter((_, i) => i !== index) }) };
}

export function setArrival(data: AufbruchData, time: string): AufbruchData | null {
  if (!data.plan || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return { ...data, plan: recompute({ ...data.plan, arrival: time }) };
}

/** Vorschlag für den Tag eines neuen Plans. */
export const tomorrowIso = (now: number = Date.now()) => isoDate(addDays(startOfToday(now), 1));
