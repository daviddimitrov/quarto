import { describe, expect, it } from "vitest";

import { auszeitText, auszeitVon, getippt, laeuft, monatsTage, monatWeiter, schritte, stehtAn, tage, zeitText, type Zeit } from "./auszeit";
import type { Task } from "./types";

const NOW = new Date("2026-12-28T12:00:00").getTime();

describe("Auszeit", () => {
  it("zeigt nur, was ansteht oder läuft", () => {
    const p = { vacationFrom: "2026-12-24", vacationTo: "2027-01-08", travelFrom: "2026-12-01", travelTo: "2026-12-27" };
    expect(auszeitVon(p, "travel", NOW)).toBeNull();
    expect(auszeitVon(null, "vacation", NOW)).toBeNull();
    const urlaub = auszeitVon(p, "vacation", NOW) as Zeit;
    expect(laeuft(urlaub, NOW)).toBe(true);
    expect(auszeitText("vacation", urlaub, NOW)).toBe("Noch 12 Tage Urlaub");
    expect(auszeitText("travel", { von: "2026-12-27", bis: "2026-12-28" }, NOW)).toBe("Noch 1 Tag verreist");
    expect(auszeitText("travel", { von: "2026-12-29", bis: "2026-12-30" }, NOW)).toMatch(/^Verreist ab .*29\. Dez.* bis .*30\. Dez/);
  });

  it("wählt den Zeitraum mit zwei Tipps", () => {
    let w = getippt(null, "2027-02-08");
    expect(w).toEqual({ von: "2027-02-08", bis: null });
    expect(getippt(w, "2027-02-01")).toEqual({ von: "2027-02-01", bis: null });
    expect(getippt(w, "2027-02-08")).toEqual({ von: "2027-02-08", bis: "2027-02-08" });
    w = getippt(w, "2027-02-19");
    expect(w).toEqual({ von: "2027-02-08", bis: "2027-02-19" });
    expect(getippt(w, "2027-02-10")).toEqual({ von: "2027-02-10", bis: null });
  });

  it("zählt Tage auch über die Zeitumstellung", () => {
    expect(tage({ von: "2027-03-27", bis: "2027-03-29" })).toBe(3);
    expect(zeitText({ von: "2027-03-27", bis: "2027-03-27" })).toMatch(/1 Tag$/);
  });

  it("baut den Monat ab Montag", () => {
    expect(monatsTage("2027-02-01")).toHaveLength(28);
    const januar = monatsTage("2027-01-01");
    expect(januar.slice(0, 5)).toEqual([null, null, null, null, "2027-01-01"]);
    expect(januar.at(-1)).toBe("2027-01-31");
    expect(monatWeiter("2026-12-01", 1)).toBe("2027-01-01");
  });

  it("fragt nur nach dem, was bis zum Ende ansteht", () => {
    const t = (id: string, x: Partial<Task>) => ({ id, name: id, ...x }) as Task;
    const tasks = [
      t("bad", { dueDate: "2027-02-10" }),
      t("spaeter", { dueDate: "2027-03-01" }),
      t("paket", { longTerm: true, deadline: "2027-02-19" }),
      t("keller", { longTerm: true }),
      t("ruht", { dueDate: "2027-02-10", inaktiv: true }),
      t("pflanze", {}),
    ];
    expect(stehtAn(tasks, "2027-02-19").map((x) => x.id)).toEqual(["bad", "paket"]);
  });

  it("fragt bei beidem zwei Zeiträume ab", () => {
    expect(schritte(["vacation"], 3)).toEqual(["art", "vacation", "fertig"]);
    expect(schritte(["travel"], 0)).toEqual(["art", "travel", "fertig"]);
    expect(schritte(["vacation", "travel"], 3)).toEqual(["art", "vacation", "travel", "zuhause", "fertig"]);
  });
});
