/** Tickets ohne React: Projekte, Labels, Changelog und der Text für Claude Code. */

export type Prio = "Niedrig" | "Mittel" | "Hoch" | "Kritisch";

export type Ticket = {
  id: string;
  projekt: string;
  titel: string;
  beschreibung: string;
  prio: Prio;
  labels: string[];
  offen: boolean;
  erledigt: string | null;
  archiviert: boolean;
  erstellt: string;
};

export const PRIOS: Prio[] = ["Niedrig", "Mittel", "Hoch", "Kritisch"];
/** Neue Projekte und Labels entstehen in der Oberfläche, diese stehen immer zur Wahl. */
export const DEFAULT_PROJECTS = ["Quarto", "Purl"];
export const DEFAULT_LABELS = ["Bug", "Feature", "Design"];

const uniq = (list: string[]) => [...new Set(list)];

export const projects = (tickets: Ticket[], extra: string[] = []) => uniq([...DEFAULT_PROJECTS, ...tickets.map((t) => t.projekt), ...extra]);
export const labels = (tickets: Ticket[]) => uniq([...DEFAULT_LABELS, ...tickets.flatMap((t) => t.labels)]);

const RANK: Record<Prio, number> = { Kritisch: 0, Hoch: 1, Mittel: 2, Niedrig: 3 };

/** Backlog: offene, nicht archivierte Tickets, wichtigste zuerst, sonst älteste zuerst. */
export const backlog = (tickets: Ticket[], projekt: string) =>
  tickets.filter((t) => t.projekt === projekt && t.offen && !t.archiviert).sort((a, b) => RANK[a.prio] - RANK[b.prio] || a.erstellt.localeCompare(b.erstellt));

/** Changelog: geschlossene Tickets (auch archivierte), neueste oben, nach Tag gruppiert. */
export function changelog(tickets: Ticket[], projekt: string): { day: string; tickets: Ticket[] }[] {
  const done = tickets.filter((t) => t.projekt === projekt && !t.offen && t.erledigt);
  const when = (t: Ticket) => t.erledigt ?? "";
  done.sort((a, b) => when(b).localeCompare(when(a)));
  const days: { day: string; tickets: Ticket[] }[] = [];
  for (const t of done) {
    const day = new Date(when(t)).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
    const last = days.at(-1);
    if (last?.day === day) last.tickets.push(t);
    else days.push({ day, tickets: [t] });
  }
  return days;
}

export const archived = (tickets: Ticket[], projekt: string) => tickets.filter((t) => t.projekt === projekt && t.archiviert);

export const upsert = (tickets: Ticket[], t: Ticket) => [...tickets.filter((x) => x.id !== t.id), t];

/** Fester Text für die Zwischenablage, Format von David vorgegeben. */
export const claudeText = (t: Ticket) => `Projekt: ${t.projekt}
Titel: ${t.titel}
Status: ${t.offen ? "Offen" : "Geschlossen"}
Priorität: ${t.prio}
Label: ${t.labels.join(", ")}

Beschreibung:
${t.beschreibung}

---
Anweisung:
Setze dieses Ticket um. Benutze dabei die Features ponytail, caveman und karpathy.
Stelle mir so viele Fragen wie du musst, um genau zu verstehen, was ich will.
Falls dieses Ticket das Frontend betrifft, schicke mir vorher 3 Entwürfe.`;
