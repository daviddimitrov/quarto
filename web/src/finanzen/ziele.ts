import type { Goal } from "./api";

const KEY = "quarto.sparziele.voll";
const kennung = (g: Goal) => `${g.account}|${g.name}|${g.soll}`;

/** Sparziele, die seit dem letzten Blick auf diesem Gerät voll geworden sind. Beim allerersten Blick keins, sonst feiern alte Ziele mit. */
export function neuVolle(goals: Goal[], storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Goal[] {
  const voll = goals.filter((g) => g.soll > 0 && g.missing <= 0);
  try {
    const vorher = storage.getItem(KEY);
    storage.setItem(KEY, JSON.stringify(voll.map(kennung)));
    if (vorher === null) return [];
    const bekannt = JSON.parse(vorher) as string[];
    return voll.filter((g) => !bekannt.includes(kennung(g)));
  } catch {
    return [];
  }
}
