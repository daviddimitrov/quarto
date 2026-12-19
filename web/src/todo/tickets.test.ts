import { describe, expect, it } from "vitest";

import { backlog, changelog, claudeText, labels, projects, type Ticket } from "./tickets";

const t = (id: string, f: Partial<Ticket> = {}): Ticket => ({
  id, projekt: "Quarto", titel: id, beschreibung: "", prio: "Mittel", labels: [], offen: true, erledigt: null, archiviert: false, erstellt: `2026-12-0${id.length}`, ...f,
});

describe("tickets", () => {
  it("Backlog nach Priorität, ohne Geschlossene, Archivierte und andere Projekte", () => {
    const list = [t("a"), t("bb", { prio: "Kritisch" }), t("c", { offen: false }), t("d", { archiviert: true }), t("e", { projekt: "Purl" })];
    expect(backlog(list, "Quarto").map((x) => x.id)).toEqual(["bb", "a"]);
  });

  it("Changelog neueste oben, archivierte bleiben drin", () => {
    const list = [t("a", { offen: false, erledigt: "2026-12-17T10:00:00+00:00" }), t("b", { offen: false, erledigt: "2026-12-19T10:00:00+00:00", archiviert: true }), t("c", { offen: false, erledigt: "2026-12-19T08:00:00+00:00" })];
    const days = changelog(list, "Quarto");
    expect(days.map((d) => d.tickets.map((x) => x.id))).toEqual([["b", "c"], ["a"]]);
  });

  it("Projekte und Labels: Standard plus benutzte", () => {
    const list = [t("a", { projekt: "Nook", labels: ["Bug", "Doku"] })];
    expect(projects(list, ["Neu"])).toEqual(["Quarto", "Purl", "Nook", "Neu"]);
    expect(labels(list)).toEqual(["Bug", "Feature", "Design", "Doku"]);
  });

  it("Text für Claude im festen Format", () => {
    const text = claudeText(t("a", { titel: "Push doppelt", prio: "Hoch", labels: ["Bug", "Design"], beschreibung: "Zeile 1\nZeile 2" }));
    expect(text.startsWith("Projekt: Quarto\nTitel: Push doppelt\nStatus: Offen\nPriorität: Hoch\nLabel: Bug, Design\n\nBeschreibung:\nZeile 1\nZeile 2\n\n---\nAnweisung:\nSetze dieses Ticket um.")).toBe(true);
    expect(text.endsWith("schicke mir vorher 3 Entwürfe.")).toBe(true);
  });
});
