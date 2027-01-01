import { describe, expect, it } from "vitest";

import { aktuell, diesenMonat, filmEvent, filmText, monatName, parseEvent, restText, resttage, wann } from "./datenights";
import type { DateEvent, DateFilm } from "./types";

const e = (art: DateEvent["art"], datum: string, eingeloest = false): DateEvent => ({ id: "1", art, name: "x", datum, notiz: "", eingeloest });

describe("Date Nights", () => {
  it("Monat und Resttage", () => {
    expect(monatName("2027-03-05")).toBe("März");
    expect(resttage("2026-12-27")).toBe(4);
    expect(resttage("2027-02-28")).toBe(0);
  });

  it("aktuell bis einschließlich des Tages, farbig nur im laufenden Monat", () => {
    const heute = "2027-01-15";
    expect(aktuell(e("event", "2027-01-15"), heute)).toBe(true);
    expect(aktuell(e("event", "2027-01-14"), heute)).toBe(false);
    expect(aktuell(e("gutschein", "", true), heute)).toBe(false);
    expect(["2027-01-31", "2027-02-01", "2027-01-01", "", "2028-01-20"].map((d) => diesenMonat(e("gutschein", d), heute))).toEqual([true, false, false, false, false]);
  });

  it("Texte", () => {
    const heute = "2027-03-01";
    expect(wann(e("event", "2027-02-25"))).toBe("Donnerstag, 25. Februar");
    expect(wann(e("gutschein", "2027-03-15"))).toBe("gültig bis 15. März 2027");
    expect(wann(e("gutschein", ""))).toBe("ohne Ablauf");
    // Über die Zeitumstellung Ende März
    expect(["2027-02-28", "2027-03-01", "2027-03-02", "2027-04-01"].map((d) => restText(e("event", d), heute))).toEqual(["vorbei", "heute", "morgen", "in 31 Tagen"]);
    expect(["2027-02-28", "2027-03-01", "2027-03-02", "2027-04-01", ""].map((d) => restText(e("gutschein", d), heute))).toEqual(["abgelaufen", "nur heute", "noch 1 Tag", "noch 31 Tage", ""]);
  });

  it("Filme aus Kino & TV", () => {
    const f: DateFilm = { id: "movie-1", type: "movie", title: "Film", releaseDate: "2027-01-14", where: "kino", providers: [], wer: [] };
    expect(filmText(f)).toBe("Kino · Gemeinsam");
    expect(filmText({ ...f, where: "stream", providers: ["Netflix", "MUBI"], wer: ["David", "Judith"] })).toBe("Netflix · David + Judith");
    expect(restText(filmEvent(f), "2027-01-01")).toBe("in 13 Tagen");
  });

  it("Schnelleingabe: am = Event, bis = Gutschein", () => {
    const now = new Date(2026, 11, 27, 11).getTime();
    expect(parseEvent("Lesung am 25. Februar", now)).toEqual({ art: "event", name: "Lesung", datum: "2027-02-25" });
    expect(parseEvent("Lesung am 25 feb 2028", now).datum).toBe("2028-02-25");
    expect(parseEvent("Konzert am See am 3.4.", now)).toEqual({ art: "event", name: "Konzert am See", datum: "2027-04-03" });
    expect(parseEvent("Massage bis 15. März", now)).toEqual({ art: "gutschein", name: "Massage", datum: "2027-03-15" });
    expect(parseEvent("Essen am Meer", now)).toEqual({ art: "gutschein", name: "Essen am Meer", datum: "" });
  });
});
