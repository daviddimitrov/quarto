import { describe, expect, it } from "vitest";

import { aenderungen, allergieWarnung, alter, anzeige, FELDER, kartenLink, standText, telLink, tierzeichen, veraltet } from "./kinder";
import type { Kind } from "./types";

const kind = (werte: Record<string, string>): Kind => ({ id: "1", name: "Kind A", geburtstag: "", erwartet: false, felder: {}, werte: Object.fromEntries(Object.entries(werte).map(([k, wert]) => [k, { wert, stand: "2027-01-10" }])) });
const w = (stand: string) => ({ wert: "28", stand });

describe("Kinder", () => {
  it.each([
    ["2026-12-26", "1 Tag"],
    ["2026-12-21", "6 Tage"],
    ["2026-12-20", "1 Woche"],
    ["2026-10-04", "12 Wochen"],
    ["2026-09-27", "3 Monate"],
    ["2025-12-28", "11 Monate"],
    ["2025-12-27", "1 Jahr"],
    ["2024-10-27", "2 Jahre, 2 Monate"],
    ["2023-12-28", "2 Jahre, 11 Monate"],
    ["2023-12-27", "3 Jahre"],
    ["2020-06-28", "6 Jahre"],
    ["2020-06-27", "6½ Jahre"],
    ["2019-12-28", "6½ Jahre"],
    ["2019-12-27", "7 Jahre"],
  ])("Alter: geboren %s ist %s", (geburtstag, text) => {
    expect(alter({ geburtstag, erwartet: false }, "2026-12-27")).toBe(text);
  });

  it("ohne Alter bei leerem oder künftigem Geburtstag", () => {
    expect(alter({ geburtstag: "", erwartet: false }, "2026-12-27")).toBe("");
    expect(alter({ geburtstag: "2027-02-01", erwartet: false }, "2026-12-27")).toBe("");
  });

  it("noch nicht geboren, auch nach dem errechneten Termin", () => {
    expect(alter({ geburtstag: "2027-04-15", erwartet: true }, "2026-12-27")).toBe("Noch nicht geboren, Termin im April 2027");
    expect(alter({ geburtstag: "2027-04-15", erwartet: true }, "2027-04-20")).toContain("Noch nicht geboren");
    expect(alter({ geburtstag: "", erwartet: true }, "2026-12-27")).toBe("Noch nicht geboren");
  });

  it.each([
    ["2022-01-31", null],
    ["2022-02-01", "tiger"],
    ["2023-01-21", "tiger"],
    ["2023-01-22", null],
    ["2027-02-05", null],
    ["2027-02-06", "ziege"],
    ["2028-01-25", "ziege"],
    ["2028-01-26", null],
    ["", null],
  ])("Tierzeichen für %s ist %s", (geburtstag, tier) => {
    expect(tierzeichen(geburtstag)).toBe(tier);
  });

  it("fragt nach 4 Monaten nach", () => {
    expect(standText(w("2026-12-27"), "2026-12-27")).toBe("heute");
    expect(standText(w("2026-12-26"), "2026-12-27")).toBe("vor 1 Tag");
    expect(standText(w("2026-08-28"), "2026-12-27")).toBe("vor 3 Monaten");
    expect(standText(w("2026-08-27"), "2026-12-27")).toBe("vor 4 Monaten, noch richtig?");
    expect(veraltet(w("2026-08-28"), "2026-12-27")).toBe(false);
  });

  it("Auswahllisten", () => {
    const [kleidung, schuhe] = FELDER.groessen;
    expect(kleidung.optionen).toContain("110");
    expect(kleidung.optionen?.at(-1)).toBe("176");
    expect([schuhe.optionen?.[0], schuhe.optionen?.at(-1)]).toEqual(["16", "42"]);
  });

  it("Einheit und Datum", () => {
    const groesse = { key: "groesse", label: "Größe", einheit: "cm" };
    expect(anzeige(groesse, "108")).toBe("108 cm");
    expect(anzeige(groesse, "108 cm")).toBe("108 cm");
    expect(anzeige({ key: "x", label: "x", datum: true }, "2030-03-01")).toBe("1. März 2030");
  });

  it("warnt nur bei echten Allergien", () => {
    expect(allergieWarnung(kind({ allergien: "Haselnuss" }))).toBe("Haselnuss");
    expect(allergieWarnung(kind({ allergien: "Keine bekannt" }))).toBe("");
    expect(allergieWarnung(kind({}))).toBe("");
  });

  it("schickt nur Geändertes und Bestätigtes", () => {
    const k = kind({ schuhe: "28", kleidung: "110", muetze: "51" });
    const form = { schuhe: "28", kleidung: "116", muetze: "", windeln: "" };
    expect(aenderungen(k, form)).toEqual({ kleidung: "116", muetze: "" });
    expect(aenderungen(k, form, ["schuhe", "windeln"])).toEqual({ schuhe: "28", kleidung: "116", muetze: "" });
  });

  it("Links für Anruf und Karte", () => {
    expect(telLink("+49 (30) 123-45")).toBe("tel:+493012345");
    expect(kartenLink("Musterweg 3, Berlin")).toBe("https://maps.apple.com/?q=Musterweg%203%2C%20Berlin");
  });
});
