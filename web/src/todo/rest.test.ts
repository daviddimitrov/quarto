import { describe, expect, it } from "vitest";

import {
  applyStep,
  chipNames,
  durationOptions,
  editFromStep,
  editFromTemplate,
  fromMin,
  gapText,
  pickDuration,
  planComplete,
  recompute,
  removeStep,
  setArrival,
  timeline,
  tomorrowIso,
} from "./aufbruch";
import { todoView, viewHash } from "./alle";
import { ABEND_ZEITEN, backlog, cleanNotification, demand, formatMinutes, intervalDays, limits, plantaText, redistributeText } from "./konto";
import { fmtDate, mediaGroups, mediaLabel, mediaShelves, mediaWhere, mediaYears, nextSeason, reviewYear, toRate, toggledWatched } from "./media";
import type { AufbruchData, AufbruchPlan, Media, Task } from "./types";

// Donnerstag, 3. Dezember 2026, 10 Uhr Ortszeit
const NOW = new Date(2026, 11, 3, 10).getTime();
const planOf = (d: AufbruchData): AufbruchPlan => d.plan as AufbruchPlan;

describe("Ansichten", () => {
  it("reads every To-Do view from the hash", () => {
    expect(["#/todo/kino", "#/todo/geschenke", "#/todo/aufbruch", "#/todo/konto", "#/todo/quatsch"].map((h) => todoView(h))).toEqual(["kino", "geschenke", "aufbruch", "konto", "heute"]);
    expect(viewHash("konto", [])).toBe("#/todo/konto");
  });
});

describe("Konto", () => {
  it("hält Tageslimit und Maximum zusammen und bietet nur gültige Abendzeiten an", () => {
    const alt = { dailyLimit: 15, maxLimit: 30 };
    expect([limits(alt, { dailyLimit: 40 }), limits(alt, { dailyLimit: 20 }), limits(alt, { maxLimit: 10 })]).toEqual([
      { dailyLimit: 40, maxLimit: 40 },
      { dailyLimit: 20, maxLimit: 30 },
      { dailyLimit: 10, maxLimit: 10 },
    ]);
    expect([ABEND_ZEITEN[0], ABEND_ZEITEN.at(-1)]).toEqual(["02:00", "23:45"]);
  });

  const t = (extra: Partial<Task>): Task => ({ id: "1", name: "x", ...extra });

  it("turns rhythms into days", () => {
    expect(["7", "0", "do", "Freitag", "15.", "eom", "", "x1", null].map(intervalDays)).toEqual([7, null, 7, 7, 30.44, 30.44, null, null, null]);
  });

  it("computes the daily demand and the backlog", () => {
    const tasks = [
      t({ id: "a", name: "Bad", duration: 30, rhythm: "7" }),
      t({ id: "b", name: "Fenster", duration: 60, rhythm: "eom" }),
      t({ id: "c", name: "Spontan", duration: 10, rhythm: "1", spontan: true }),
      t({ id: "d", name: "Einmal", duration: 10, rhythm: "0" }),
      t({ id: "e", name: "Ohne", rhythm: "7" }),
    ];
    const d = demand(tasks, 5);
    expect(d.items.map((x) => x.task.id)).toEqual(["a", "b"]);
    expect(d.total).toBeCloseTo(30 / 7 + 60 / 30.44);
    expect(d).toMatchObject({ needed: 7, over: true });
    expect(demand(tasks, 10).over).toBe(false);
    expect(formatMinutes(6.2857)).toBe("6,3");
    expect(
      backlog(
        [
          t({ dueDate: "2026-12-01", duration: 20 }),
          t({ dueDate: "2026-12-02" }),
          t({ dueDate: "2026-12-01", today: 1 }),
          t({ dueDate: "2026-12-05" }),
          t({ dueDate: "2026-12-01", evergreen: true }),
          t({}),
        ],
        NOW,
      ),
    ).toEqual({ count: 2, minutes: 20 });
  });

  it("writes the messages like before", () => {
    expect(redistributeText({ moved: 0, until: null })).toBe("Nichts überfällig.");
    expect(redistributeText({ moved: 3, until: "2026-12-08" })).toBe("3 Aufgaben bis 8.12. verteilt.");
    expect(redistributeText({ moved: 3, until: null })).toBe("3 Aufgaben bis  verteilt.");
    expect(plantaText(null)).toBe("Verbunden.");
    expect(plantaText({ faellig: 0 })).toBe("Heute ist nichts zu gießen oder zu düngen.");
    expect(plantaText({ faellig: 2, neu: 1, entfernt: 0 })).toBe("2 Pflanzenaufgaben auf heute (1 neu, 0 entfernt).");
    expect(plantaText({ faellig: 2 })).toBe("2 Pflanzenaufgaben auf heute (0 neu, 0 entfernt).");
  });

  it("cleans notifications", () => {
    expect(cleanNotification({ time: "07:52", days: "werktags", kind: "offen" })).toEqual({ time: "07:45", days: "werktags", kind: "offen" });
    expect(cleanNotification({ time: "7 Uhr", days: "nie", kind: "x" })).toEqual({ time: "07:30", days: "taeglich", kind: "morgen" });
    expect(cleanNotification({})).toEqual({ time: "07:30", days: "taeglich", kind: "morgen" });
  });
});

describe("Aufbruch", () => {
  const data = (): AufbruchData => ({
    plan: { date: "2026-12-03", arrival: "09:00", steps: [{ name: "Bahn", start: "08:20", fixed: true, minutes: 30 }, { name: "Laufen", start: "00:00", minutes: 10 }] },
    steps: [
      { name: "Aufstehen", minutes: 20 },
      { name: "Duschen", minutes: 15 },
      { name: "Bahn", fixed: true },
      { name: "Laufen", minutes: 10 },
    ],
    before: { Bahn: ["Duschen"] },
  });

  it("computes start times backwards and keeps fixed ones", () => {
    const plan = recompute(planOf(data()));
    expect(plan.steps.map((s) => s.start)).toEqual(["08:20", "08:50"]);
    expect(fromMin(-30)).toBe("23:30");
    expect(tomorrowIso(NOW)).toBe("2026-12-04");
  });

  it("offers the usual steps first and stops after getting up", () => {
    expect(chipNames(data())).toEqual(["Duschen", "Aufstehen"]);
    expect(chipNames({ ...data(), plan: null })).toEqual([]);
    expect(chipNames({ ...data(), plan: { date: "x", arrival: "09:00", steps: [] }, before: {} })).toEqual(["Aufstehen", "Duschen", "Bahn", "Laufen"]);
    expect(planComplete({ date: "x", arrival: "09:00", steps: [{ name: "Aufstehen", start: "06:00" }] })).toBe(true);
  });

  it("builds the timeline with gaps and marks the next step today", () => {
    const plan = recompute(planOf(data()));
    const rows = timeline(plan, "2026-12-03", 8 * 60 + 30);
    expect(rows.map((r) => [r.kind, r.start, r.dur, r.gap, r.next, r.past])).toEqual([
      ["step", "08:20", "fest · 30 min", 0, false, true],
      ["step", "08:50", "10 min", 0, true, false],
      ["arrival", "09:00", "", 0, false, false],
    ]);
    const other = timeline({ ...plan, steps: [{ name: "Bahn", start: "08:00", fixed: true }, { name: "Kaffee", start: "08:40", minutes: 30 }] }, "2026-12-01", 0);
    expect(other.map((r) => [r.dur, r.gap, r.past])).toEqual([
      ["fest", 0, false],
      ["30 min", -10, false],
      ["", 0, false],
    ]);
    expect(timeline(plan, "2026-12-03", 23 * 60).every((r) => r.past)).toBe(true);
    expect(timeline({ ...plan, steps: [{ name: "Laufen", start: "08:00", minutes: 10 }] }, "x", 0)[0].gap).toBe(50);
    expect([gapText(50), gapText(-10), gapText(0)]).toEqual(["50 min frei", "10 min zu knapp", null]);
  });

  it("edits steps", () => {
    const d = data();
    expect(editFromTemplate(d, "Bahn")).toEqual({ index: null, name: "Bahn", mode: "fixed", minutes: null, fixedTime: "" });
    expect(editFromTemplate(d, "Duschen")).toMatchObject({ mode: "dur", minutes: 15 });
    expect(editFromTemplate(d, null)).toMatchObject({ name: "", minutes: 10 });
    expect(editFromStep(planOf(d), 0)).toEqual({ index: 0, name: "Bahn", mode: "fixed", minutes: 30, fixedTime: "08:20" });
    expect(editFromStep(planOf(d), 1)).toMatchObject({ mode: "dur", fixedTime: "" });
    expect(durationOptions(null)).toHaveLength(7);
    expect(durationOptions(25)).toContain(25);
    const fixed = editFromStep(planOf(d), 0);
    expect(pickDuration(fixed, 30).minutes).toBeNull();
    expect(pickDuration({ ...fixed, mode: "dur" }, 30).minutes).toBe(30);

    const added = applyStep(d, { index: null, name: " Kaffee ", mode: "dur", minutes: 15, fixedTime: "" }) as AufbruchData;
    expect(added.plan?.steps.map((s) => [s.name, s.start])).toEqual([
      ["Kaffee", "08:05"],
      ["Bahn", "08:20"],
      ["Laufen", "08:50"],
    ]);
    expect(added.steps.at(-1)).toEqual({ name: "Kaffee", minutes: 15, fixed: false });
    const changed = applyStep(d, { index: 0, name: "bahn", mode: "fixed", minutes: null, fixedTime: "08:10" }) as AufbruchData;
    expect(changed.plan?.steps[0]).toEqual({ name: "bahn", fixed: true, start: "08:10" });
    expect(changed.steps).toHaveLength(4);
    expect(applyStep(d, { index: null, name: " ", mode: "dur", minutes: 5, fixedTime: "" })).toBeNull();
    expect(applyStep(d, { index: null, name: "Zug", mode: "fixed", minutes: 5, fixedTime: "" })).toBeNull();
    expect(applyStep({ ...d, plan: null }, { index: null, name: "Zug", mode: "dur", minutes: 5, fixedTime: "" })).toBeNull();
    expect(applyStep(d, { index: null, name: "Zug", mode: "dur", minutes: null, fixedTime: "" })?.plan?.steps[0].minutes).toBe(0);

    expect(removeStep(d, 0).plan?.steps.map((s) => s.name)).toEqual(["Laufen"]);
    expect(removeStep({ ...d, plan: null }, 0).plan).toBeNull();
    expect(setArrival(d, "09:30")?.plan?.steps[1].start).toBe("09:20");
    expect(setArrival(d, "25:00")).toBeNull();
    expect(setArrival({ ...d, plan: null }, "09:30")).toBeNull();
  });
});

describe("Kino & TV", () => {
  it("Rückblick-Jahr nur im Januar", () => {
    expect(reviewYear(new Date(2027, 0, 15).getTime())).toBe(2026);
    expect(reviewYear(new Date(2026, 11, 14).getTime())).toBeNull();
  });

  const m = (extra: Partial<Media>): Media => ({ id: "movie-1", type: "movie", title: "Film", ...extra });

  it("tells where and when", () => {
    expect(fmtDate("2026-12-17", false, NOW)).toBe("17. Dez.");
    expect(fmtDate("2027-01-15", false, NOW)).toBe("15. Jan. 2027");
    expect(fmtDate("2026-12-17", true, NOW)).toBe("17. Dez. 2026");
    expect(mediaWhere({ where: "kino" }, NOW)).toBe("Kino, Termin offen");
    expect(mediaWhere({ where: "kino", releaseDate: "2026-12-17" }, NOW)).toBe("Kino ab 17. Dez.");
    expect(mediaWhere({ where: "kino", releaseDate: "2026-11-17" }, NOW)).toBe("im Kino seit 17. Nov.");
    expect(mediaWhere({ providers: ["Apple TV+"], releaseDate: "2027-01-15", estimated: true }, NOW)).toBe("Apple TV+ · ab 15. Jan. 2027 · voraussichtlich");
    expect(mediaWhere({ releaseDate: "2027-01-15" }, NOW)).toBe("ab 15. Jan. 2027");
    expect(mediaWhere({ providers: ["Netflix", "Prime", "Disney+", "RTL+"], releaseDate: "2026-01-01" }, NOW)).toBe("Netflix, Prime, Disney+");
    expect(mediaWhere({ releaseDate: "2026-11-01", estimated: true }, NOW)).toBe("erschienen 1. Nov.");
    expect(mediaWhere({}, NOW)).toBe("Termin offen");
    expect([mediaLabel({ type: "tv", season: 2 }), mediaLabel({ type: "tv" }), mediaLabel({ type: "movie" })]).toEqual(["Staffel 2", "Serie", "Film"]);
  });

  it("groups the list and toggles watched", () => {
    const items = [
      m({ id: "a", available: true, releaseDate: "2026-11-01" }),
      m({ id: "b", available: true, releaseDate: "2026-12-01" }),
      m({ id: "c", releaseDate: "2027-02-01" }),
      m({ id: "d", releaseDate: "2026-12-20" }),
      m({ id: "e" }),
      m({ id: "f", watched: true, releaseDate: "2026-01-01" }),
      m({ id: "g", watched: true }),
    ];
    expect(mediaGroups(items, NOW).map((g) => [g.name, g.items.map((x) => x.id), g.collapsible])).toEqual([
      ["Jetzt verfügbar", ["b", "a"], false],
      ["Demnächst", ["d", "c"], false],
      ["Termin offen", ["e"], false],
    ]);
    expect(mediaGroups([], NOW)).toEqual([]);
    expect(toggledWatched(m({ releaseDate: "2026-11-01" }), NOW)).toMatchObject({ watched: true, available: false });
    expect(toggledWatched(m({ watched: true, releaseDate: "2026-11-01" }), NOW)).toMatchObject({ watched: false, available: true });
    expect(toggledWatched(m({ watched: true }), NOW).available).toBe(false);
    expect(toggledWatched(m({ rating: 2 }), NOW)).toMatchObject({ rating: null, year: new Date(NOW).getFullYear() });
    expect(toggledWatched(m({ watched: true, year: 2025 }), NOW).year).toBeNull();
  });

  it("collects years, shelves and what still needs hearts", () => {
    const items = [
      m({ id: "a", type: "movie", watched: true, year: 2026, rating: 3 }),
      m({ id: "b", type: "tv", watched: true, year: 2026, rating: null }),
      m({ id: "c", type: "movie", watched: true, year: 2026, rating: 0 }),
      m({ id: "d", type: "movie", watched: true, year: 2025, rating: 1 }),
      m({ id: "e", type: "movie" }),
    ];
    expect(toRate(items).map((x) => x.id)).toEqual(["b"]);
    expect(mediaYears(items).map((y) => [y.year, y.movies, y.seasons, y.aborted])).toEqual([
      [2026, 1, 1, 1],
      [2025, 1, 0, 0],
    ]);
    expect(mediaShelves(items.slice(0, 3)).map((s) => [s.name, s.items.map((x) => x.id)])).toEqual([
      ["Lieblinge", ["a"]],
      ["Abgebrochen", ["c"]],
      ["Noch ohne Herzen", ["b"]],
    ]);
  });

  it("preselects the next season", () => {
    expect(nextSeason([{ season: 1, airDate: "2024-01-01" }, { season: 2, airDate: "2027-01-01" }, { season: 3 }], NOW)).toBe(2);
    expect(nextSeason([{ season: 1, airDate: "2024-01-01" }, { season: 2, airDate: "2025-01-01" }], NOW)).toBe(2);
    expect(nextSeason([], NOW)).toBeNull();
  });
});
