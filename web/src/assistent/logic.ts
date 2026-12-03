import type { State as EinkaufState } from "../einkauf/api";
import type { TaskAction } from "../todo/api";
import type { Task } from "../todo/types";

/** Eine Aktion aus dem Plan, vom Server geprüft. `text` steht so auf der Karte. */
export type Aktion =
  | { typ: "aufgabe_neu"; name: string; deadline: string | null; arbeit: boolean; text: string }
  | { typ: "aufgabe_erledigt" | "aufgabe_heute" | "aufgabe_morgen" | "aufgabe_naechste_woche"; ref: string; liste: "heute" | "einmalig" | "evergreens"; text: string }
  | { typ: "einkauf_neu"; name: string; menge: number | null; einheit: string; text: string }
  | { typ: "einkauf_abhaken" | "vorrat_auf_liste" | "rezept_einplanen"; ref: string; text: string };

export interface Plan {
  antwort: string;
  aktionen: Aktion[];
  budget: { verbraucht: number; grenze: number };
  /** Nur bei Spracheingabe: was verstanden wurde. */
  text?: string;
}

const entry = (t: { id: string | number; name: string }) => ({ id: String(t.id), name: t.name });

/** Was der Assistent über die App wissen muss: nur IDs, Namen und ein paar Angaben, nichts aus den Finanzen. */
export function buildKontext(todo: { today: Task[]; long: Task[]; evergreens: Task[] }, einkauf: EinkaufState | null) {
  return {
    aufgaben: {
      heute: todo.today.map(entry),
      einmalig: todo.long.map((t) => ({ ...entry(t), deadline: t.deadline ?? "" })),
      evergreens: todo.evergreens.map(entry),
    },
    einkauf: einkauf
      ? {
          liste: einkauf.list.map((g) => ({ id: g.key, name: g.name, menge: g.qty, einheit: g.unit, erledigt: g.done })),
          vorrat: einkauf.staples.map((s) => ({ id: s.id, name: s.name, offen: s.open })),
          rezepte: einkauf.recipes.map(entry),
          katalog: einkauf.suggestions.map((s) => s.name),
        }
      : {},
  };
}

/** „2026-12-04“ -> „4.12.2026“, so versteht es die Schnelleingabe von Einmalig (parseDeadline). */
export function quickInput(a: { name: string; deadline: string | null; arbeit: boolean }): string {
  const name = a.name.replace(/,/g, " ").trim();
  const m = a.deadline ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.deadline) : null;
  const bis = m ? ` bis ${Number(m[3])}.${Number(m[2])}.${m[1]}` : "";
  return `${a.arbeit ? "a: " : ""}${name}${bis}`;
}

const TASK_ACTIONS: Record<string, TaskAction> = {
  aufgabe_erledigt: "done",
  aufgabe_morgen: "tomorrow",
  aufgabe_naechste_woche: "next-week",
};

export interface Schritte {
  neu: string[];
  /** Je Aktion die Aufgaben-IDs, damit pro Art nur einmal Rückgängig nötig ist. */
  run: [TaskAction, string[]][];
  evergreens: string[];
  einkauf: Aktion[];
}

/** Sortiert die bestätigten Aktionen in die Aufrufe von To-Do und Einkauf. */
export function schritte(aktionen: Aktion[]): Schritte {
  const out: Schritte = { neu: [], run: [], evergreens: [], einkauf: [] };
  const add = (action: TaskAction, id: string) => {
    const found = out.run.find(([a]) => a === action);
    if (found) found[1].push(id);
    else out.run.push([action, [id]]);
  };
  for (const a of aktionen) {
    if (a.typ === "aufgabe_neu") out.neu.push(quickInput(a));
    else if (a.typ === "aufgabe_heute") {
      if (a.liste === "evergreens") out.evergreens.push(a.ref);
      else add("to-today", a.ref);
    } else if (a.typ in TASK_ACTIONS && "ref" in a) add(TASK_ACTIONS[a.typ], a.ref);
    else out.einkauf.push(a);
  }
  return out;
}

/** „0,12 $ von 1,00 $ diesen Monat“ */
export function budgetText(b: { verbraucht: number; grenze: number }): string {
  const fmt = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${fmt(b.verbraucht)} $ von ${fmt(b.grenze)} $ diesen Monat`;
}
