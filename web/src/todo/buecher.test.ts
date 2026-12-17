import { describe, expect, it } from "vitest";

import { heightText, pageStats, stackCm, stackOf, ratedBy, sameBook, readings, authorOfYear, bestMonth, bothRead, countdown, crownChoices, durationText, extremes, firstYear, publishedText, readHours, recommendPrompt, reviewYear, shareFan, shelves, sinceText, timeline, timeTravel, topGenre, yearKing, yearReview } from "./buecher";
import type { Book } from "./types";

const book = (id: string, rating: number | null, year = 2025, status: Book["status"] = "gelesen"): Book => ({ id, title: id, author: "", status, rating, year });
const NOW = new Date("2026-12-13T12:00:00Z").getTime();

const timed = (id: string, started: string | null, finished: string | null, rating = 2): Book => ({ ...book(id, rating, 2026), started, finished });

describe("Bücher", () => {
  it("jede Lesung zählt in ihrem Jahr, mit Nummer und der einen Bewertung des Buchs", () => {
    const b: Book = { ...book("a", 3, 2026), reads: [{ year: 2023, crown: true }, { year: 2026 }] };
    expect(readings([b]).map((r) => [r.year, r.rating, r.n, r.crown])).toEqual([
      [2023, 3, 1, true],
      [2026, 3, 3, false],
    ]);
    const lese: Book = { ...book("l", 2, 2026, "lese"), reads: [{ year: 2024 }] };
    expect(readings([lese]).map((r) => [r.status, r.year, r.rating, r.n])).toEqual([["gelesen", 2024, 2, 1]]);
    expect(readings([book("x", 2)]).map((r) => r.n)).toEqual([1]);
  });
  it("zeigt Bewertungen der anderen nur für Gelesenes mit gleichem Titel", () => {
    const people = [
      { name: "Judith", rated: [{ title: "Der Astronaut: Roman", rating: 2 }, { title: "Eva", rating: 3, sachbuch: true }] },
      { name: "Du", rated: [book("Eva", null, 2026, "merk")] },
    ];
    expect(ratedBy(people, { title: "Der  Astronaut" })).toEqual([{ name: "Judith", rating: 2, sachbuch: undefined }]);
    expect(ratedBy(people, { title: "eva" })).toEqual([{ name: "Judith", rating: 3, sachbuch: true }]);
  });
  it("gleicher Titel, anderer Autor ist ein anderes Buch", () => {
    const bolz = { title: "Nullerjahre", author: "Hendrik Bolz" };
    expect(sameBook(bolz, { title: "Nullerjahre: Jugend", author: "Anna Muster, Hendrik Bolz" })).toBe(true);
    expect(sameBook(bolz, { title: "Nullerjahre (TB)", author: "Hendrik Bolz" })).toBe(true);
    expect(sameBook(bolz, { title: "Nullerjahre", author: "Franz Walter" })).toBe(false);
    expect(sameBook(bolz, { title: "Nullerjahre", author: "Mecklenburgisches Staatstheater" })).toBe(false);
    expect(sameBook({ ...bolz, id: "x" }, { title: "Anders", googleId: "x" })).toBe(true);
    expect(sameBook({ title: "Nullerjahre", author: "" }, bolz)).toBe(true);
    expect(ratedBy([{ name: "Judith", rated: [{ ...bolz, rating: 2 }] }], { title: "Nullerjahre", author: "Franz Walter" })).toEqual([]);
  });
  it("Lesedauer erst ab 1 Stunde, alter Start ohne Uhrzeit zählt ab 0 Uhr", () => {
    expect(readHours(timed("a", "2026-12-16T08:00", "2026-12-16T08:59"))).toBeNull();
    expect(readHours(timed("b", null, "2026-12-16T08:00"))).toBeNull();
    expect(readHours(timed("c", "2026-12-16", "2026-12-16T05:00"))).toBe(5);
    expect(readHours({ ...timed("d", null, null), days: 4 })).toBe(96); // Nachtrag in Tagen
    expect([durationText(5.4), durationText(30), durationText(80)]).toEqual(["5 Std.", "1 Tag", "3 Tage"]);
  });

  it("längste und kürzeste Lektüre ohne Abgebrochene, Gleichstand zeigt alle, unter 2 Büchern nichts", () => {
    const x = extremes([
      timed("lang", "2026-01-01T00:00", "2026-01-11T00:00"),
      timed("kurz1", "2026-02-01T10:00", "2026-02-01T13:00"),
      timed("kurz2", "2026-03-01T10:00", "2026-03-01T13:10"),
      timed("ab", "2025-01-01T00:00", "2026-01-01T00:00", 0),
    ]);
    expect([x?.longest.map((b) => b.id), x?.long, x?.shortest.map((b) => b.id), x?.short]).toEqual([["lang"], "10 Tage", ["kurz2", "kurz1"], "3 Std."]);
    expect(extremes([timed("a", "2026-01-01T00:00", "2026-01-02T00:00"), timed("b", null, null)])).toBeNull();
  });

  it("sortiert Gelesenes in Regale nach Herzen, Neues zuerst, leere fallen weg", () => {
    const s = shelves([book("a", 3, 2024), book("b", 3, 2026), book("c", 0), book("d", null, 2026, "lese")]);
    expect(s.map((x) => [x.name, x.books.map((b) => b.id)])).toEqual([
      ["Lieblinge", ["b", "a"]],
      ["Abgebrochen", ["c"]],
    ]);
  });

  it("zeigt Erscheinungsdatum für Kommendes und Jahr für Erschienenes", () => {
    expect(publishedText("2027-03-12", NOW)).toBe("erscheint 12. März 2027");
    expect(publishedText("2027", NOW)).toBe("erscheint 2027");
    expect(publishedText("2016-07-26", NOW)).toBe("erschienen 2016");
    expect(publishedText(null, NOW)).toBe("");
  });

  it("Jahresrückblick zählt gelesen, abgebrochen und 3-Herzen-Highlights je Lesejahr", () => {
    const r = yearReview([book("a", 3, 2026), book("b", 1, 2026), book("c", 0, 2026), book("d", 2, 2024), book("e", null, 2026, "lese"), book("f", null, 2026)]);
    expect(r.map((y) => [y.year, y.read, y.aborted, y.highlights.map((b) => b.id)])).toEqual([
      [2026, 2, 1, ["a"]],
      [2024, 1, 0, []],
    ]);
  });

  it("zeigt den Rückblick des Vorjahrs nur im Januar auf der Startseite", () => {
    expect(reviewYear(new Date(2027, 0, 15).getTime())).toBe(2026);
    expect(reviewYear(new Date(2026, 11, 14).getTime())).toBeNull();
  });

  it("Prompt für Claude enthält Skala und alle Bücher mit Autor, Jahr und Wertung", () => {
    const p = recommendPrompt([{ ...book("Dark Matter", 1, 2026), author: "Blake Crouch" }, book("x", 0, 2024), book("y", null, 2026, "lese"), book("z", null, 2026, "merk")]);
    expect(p).toContain("Skala: 3 Herzen = Liebling");
    expect(p).toContain("- Dark Matter – Blake Crouch – 2026 – 1 Herz");
    expect(p).toContain("- x – ? – 2024 – abgebrochen");
    expect(p).toContain("Lese ich gerade:\n- y");
    expect(p).toContain("Merkliste:\n- z");
    const nur = recommendPrompt([{ ...book("a", 2), year: undefined }, book("b", 3), book("c", 1)]);
    expect(nur).toContain("- a – ? – ? – 2 Herzen");
    expect(nur.indexOf("- b")).toBeLessThan(nur.indexOf("- c"));
    expect(nur).not.toContain("Merkliste");
  });

  it("seit wann ich lese und Countdown bis zum Erscheinen", () => {
    expect([sinceText("2026-12-13T07:00", NOW), sinceText("2026-12-12", NOW), sinceText("2026-12-06T22:00", NOW), sinceText(null, NOW)]).toEqual(["seit heute", "seit gestern", "seit 7 Tagen", ""]);
    expect([countdown("2026-12-14", NOW), countdown("2026-12-25", NOW), countdown("2027-03-13", NOW)]).toEqual(["morgen", "noch 12 Tage", "in 3 Monaten"]);
    expect([countdown("2026-12-13", NOW), countdown("2027", NOW), countdown(null, NOW)]).toEqual(["", "", ""]);
  });

  it("Zeitleiste erst ab 3 Büchern mit Start und Ende, mit längster Pause", () => {
    const books = [timed("a", "2026-01-01T00:00", "2026-01-15T00:00"), timed("b", "2026-01-10T00:00", "2026-02-01T00:00"), timed("c", "2026-04-01T00:00", "2026-04-10T00:00")];
    const t = timeline([...books, timed("alt", null, null), { ...timed("nach", null, null), days: 3 }], 2026);
    expect(t?.bars.map((b) => b.book.id)).toEqual(["a", "b", "c"]);
    expect(t?.bars[0].from).toBe(0);
    expect(t?.pauseWeeks).toBe(8);
    expect(timeline(books.slice(0, 2), 2026)).toBeNull();
  });

  it("beide gelesen nach Titel, uneinig erst ab 2 Herzen Unterschied", () => {
    const mine = [{ ...book("Momo", 3), title: "Momo" }, { ...book("Gym", 1), title: "Gym" }, book("Nur ich", 2)];
    const r = bothRead(mine, [{ title: "momo", rating: 0 }, { title: "Gym", rating: 2 }]);
    expect(r.both.map((b) => [b.title, b.mine, b.theirs])).toEqual([["Momo", 3, 0], ["Gym", 1, 2]]);
    expect(r.apart?.title).toBe("Momo");
    expect(bothRead(mine, [{ title: "Gym", rating: 2 }]).apart).toBeNull();
  });

  it("Teilen-Fächer: Lieblinge zuerst, ohne Abgebrochene, höchstens 5", () => {
    const fan = shareFan([book("a", 1), book("b", 3), book("c", 0), book("d", 2), book("e", 1), book("f", 1), book("g", 2)]);
    expect(fan.map((b) => b.id)).toEqual(["b", "d", "g", "a", "e"]);
  });

  it("Genre, Autor:in, Zeitreise und Monat erst mit genug Daten", () => {
    const b = (id: string, rating: number, extra: Partial<Book>) => ({ ...book(id, rating, 2026), ...extra });
    const books = [
      b("a", 3, { genre: "Thriller", author: "Kessler", published: "2019-01-01", finished: "2026-03-02T20:00" }),
      b("b", 2, { genre: "Thriller", author: "Kessler", published: "2024", finished: "2026-03-20T20:00" }),
      b("c", 1, { genre: "Roman", author: "Weir", published: "2011-05", finished: "2026-07-01T20:00" }),
      b("d", 0, { genre: "Roman", author: "Weir", published: "1990", finished: "2026-07-02T20:00" }),
    ];
    expect(topGenre(books)?.genre).toBe("Thriller");
    expect(authorOfYear(books)?.author).toBe("Kessler");
    const t = timeTravel(books);
    expect([t?.oldest.id, t?.newest.id, t?.avg]).toEqual(["c", "b", 2018]);
    expect(bestMonth(books)?.month).toBe("März");
    const few = books.slice(0, 2);
    expect([topGenre(few), timeTravel(few), bestMonth(few), authorOfYear([books[0], books[2]])]).toEqual([null, null, null, null]);
    expect(bestMonth([...few, b("x", 2, { finished: "2026-01-01" })])).toBeNull();
  });

  it("Buch des Jahres aus Lieblingen, sonst aus zwei Herzen", () => {
    expect(crownChoices([book("a", 3), book("b", 2)]).map((b) => b.id)).toEqual(["a"]);
    expect(crownChoices([book("b", 2), book("c", 1)]).map((b) => b.id)).toEqual(["b"]);
  });

  it("Einziger Kandidat ist automatisch Buch des Jahres, sonst nur das gekrönte", () => {
    expect(yearKing([book("a", 3), book("b", 2)])?.id).toBe("a");
    expect(yearKing([book("a", 3), book("b", 3)])).toBeUndefined();
    expect(yearKing([book("a", 3), { ...book("b", 3), crown: true }])?.id).toBe("b");
    expect(yearKing([book("c", 1)])).toBeUndefined();
  });

  it("Erstausgabe schlägt Neuauflage", () => {
    expect(firstYear({ ...book("o", 3), published: "2021-05-01", firstYear: 1949 })).toBe(1949);
    expect(firstYear({ ...book("o", 3), published: "2021" })).toBe(2021);
    expect(firstYear(book("o", 3))).toBe(0);
  });
});

describe("Seiten im Rückblick", () => {
  const b = (id: string, pages: number | null, rating = 2) => ({ id, title: id, author: "", status: "gelesen" as const, rating, year: 2026, pages });
  it("zählt nur gelesene mit Seitenzahl, dickstes und dünnstes bei Gleichstand alle", () => {
    const p = pageStats([b("a", 554), b("b", 169), b("c", 169), b("d", 900, 0), b("e", null)]);
    expect(p?.total).toBe(892);
    expect(p?.thickest.map((x) => x.id)).toEqual(["a"]);
    expect(p?.thinnest.map((x) => x.id)).toEqual(["b", "c"]);
    expect(pageStats([b("a", 554), b("e", null)])).toBeNull();
  });
  it("rechnet die Stapelhöhe und schreibt sie lesbar", () => {
    expect(stackCm(3875, 12)).toBe(31);
    expect(stackCm(10, 0)).toBe(1);
    expect(heightText(31)).toBe("31 cm");
    expect(heightText(245)).toBe("2,45 m");
  });
});

describe("Stapel im Vergleich", () => {
  it("zählt nur gelesene mit Seitenzahl", () => {
    expect(stackOf([{ rating: 2, pages: 3875 }, { rating: 0, pages: 900 }, { rating: 1, pages: null }])).toBe(stackCm(3875, 1));
    expect(stackOf([{ rating: 0, pages: 900 }])).toBe(0);
  });
});
