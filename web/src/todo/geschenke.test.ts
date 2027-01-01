import { describe, expect, it } from "vitest";

import { boughtIdeas, givenIdeas, istPrivat, linkHost, openIdeas, personSummary, regelLang, removeIdea, stand, suggestedAnlass, terminGruppen, terminPersonen, terminTag, upsertIdea, upsertPerson, verschenktText } from "./geschenke";
import type { GiftData, GiftIdea, GiftPerson } from "./types";

const idea = (id: string, extra: Partial<GiftIdea> = {}): GiftIdea => ({ id, name: id, link: "", notiz: "", created: `2026-01-0${id.length}`, verschenkt: null, ...extra });
const mama: GiftPerson = {
  id: "p1",
  name: "Mama",
  hiddenFrom: [],
  ideen: [
    idea("buch"),
    idea("a"),
    idea("schal", { verschenkt: { anlass: "Weihnachten", datum: "2025-12-24" } }),
    idea("tee", { verschenkt: { anlass: "Geburtstag", datum: "2026-03-02" } }),
  ],
};
const data: GiftData = {
  personen: [mama],
  anlaesse: ["Geburtstag", "Weihnachten"],
  mitglieder: [
    { id: "u1", name: "David" },
    { id: "u2", name: "Judith" },
  ],
};

describe("Geschenke", () => {
  it("splits open and given ideas", () => {
    expect(openIdeas(mama).map((i) => i.id)).toEqual(["a", "buch"]);
    expect(givenIdeas(mama).map((i) => i.id)).toEqual(["tee", "schal"]);
    expect(personSummary(mama)).toBe("2 Ideen · 2 verschenkt");
    expect(personSummary({ ...mama, ideen: [idea("x")] })).toBe("1 Idee");
    expect(verschenktText(givenIdeas(mama)[1])).toBe("Weihnachten · 2025");
  });

  it("shows only the host of a link", () => {
    expect(linkHost("https://www.amazon.de/dp/123?x=1")).toBe("amazon.de");
    expect(linkHost("kaputt")).toBe("");
  });

  it("counts old hidden lists as private", () => {
    expect(istPrivat({ ...mama, hiddenFrom: ["u2"] })).toBe(true);
    expect(istPrivat({ ...mama, privat: true })).toBe(true);
    expect(istPrivat(mama)).toBe(false);
  });

  it("keeps bought gifts apart until they are given", () => {
    const p = { ...mama, ideen: [idea("a"), idea("bb", { besorgt: true }), idea("ccc", { besorgt: true, verschenkt: { anlass: "Ostern", datum: "2026", gut: true } })] };
    expect(openIdeas(p).map((i) => i.id)).toEqual(["a"]);
    expect(boughtIdeas(p).map((i) => i.id)).toEqual(["bb"]);
    expect(givenIdeas(p).map((i) => i.id)).toEqual(["ccc"]);
    expect(personSummary(p)).toBe("1 Idee · 1 besorgt · 1 verschenkt");
    expect(stand([mama, p])).toBe("1 besorgt");
    expect(stand([mama])).toBe("2 Ideen");
    expect(stand([])).toBe("keine Idee");
  });

  it("updates people and ideas in place", () => {
    const withAnton = upsertPerson(data, { id: "p2", name: "Anton", hiddenFrom: [], ideen: [] });
    expect(withAnton.personen.map((p) => p.name)).toEqual(["Anton", "Mama"]);
    const renamed = upsertPerson(data, { ...mama, name: "Mutti", ideen: [] });
    expect(renamed.personen[0].ideen).toHaveLength(4);
    const given = upsertIdea(data, "p1", idea("buch", { verschenkt: { anlass: "Muttertag", datum: "2026-05-10" } }));
    expect(given.anlaesse).toContain("Muttertag");
    expect(givenIdeas(given.personen[0])[0].id).toBe("buch");
    expect(removeIdea(data, "p1", "a").personen[0].ideen).toHaveLength(3);
  });

  it("suggests an occasion", () => {
    expect(suggestedAnlass(mama, new Date(2026, 11, 4))).toBe("Weihnachten");
    expect(suggestedAnlass(mama, new Date(2026, 5, 4))).toBe("Geburtstag");
    expect(suggestedAnlass({ ...mama, ideen: [] }, new Date(2026, 5, 4))).toBe("Geburtstag");
  });
});

describe("Anlässe", () => {
  it("zeigt Datum, Personen und Ideen", () => {
    const anton: GiftPerson = { id: "p2", name: "Anton", hiddenFrom: [], ideen: [] };
    const zwei = { ...data, personen: [anton, mama] };
    const t = { id: "t", name: "Ostern", regel: "ostern", personen: ["p1", "p2"], naechster: "2027-03-28" };
    expect(terminTag(t)).toBe("28.3.");
    expect(terminPersonen(t, zwei)).toBe("Anton, Mama");
    expect(terminPersonen({ ...t, personen: [] }, zwei)).toBe("noch niemand");
    expect(regelLang("02-29")).toBe("29. Februar");
  });

  it("zeigt alle Anlässe bis 30 Tage nach dem nächsten", () => {
    const t = (naechster: string) => ({ id: naechster, name: naechster, regel: "x", personen: [], naechster });
    const g = terminGruppen(["2026-12-24", "2026-12-24", "2027-01-23", "2027-01-24"].map(t));
    expect(g.erster?.id).toBe("2026-12-24");
    expect(g.bald.map((x) => x.id)).toEqual(["2026-12-24", "2027-01-23"]);
    expect(g.weitere.map((x) => x.id)).toEqual(["2027-01-24"]);
    expect(terminGruppen([])).toEqual({ erster: undefined, bald: [], weitere: [] });
  });
});
