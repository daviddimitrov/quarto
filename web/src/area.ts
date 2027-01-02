/** Die Hauptbereiche der App. Der aktive Bereich steht im URL-Hash, damit ein Reload dort bleibt. */
import { darf, type Bereich } from "./rechte";
import { userGroups } from "./auth";

export const AREAS = [
  { key: "todo", label: "To-Do", icon: "bi-check2-square" },
  { key: "einkauf", label: "Einkauf", icon: "bi-cart3" },
  { key: "finanzen", label: "Finanzen", icon: "bi-wallet2" },
  { key: "freizeit", label: "Freizeit", icon: "bi-stars" },
  { key: "kinder", label: "Kinder", icon: "bi-balloon-heart" },
] as const;

export type Area = (typeof AREAS)[number]["key"];
type AreaInfo = { key: Area; label: string; icon: string };

export const DEFAULT_AREA: Area = "todo";

/** Ein Bereich der Navigation erscheint, sobald das Konto eine seiner Ansichten darf (rollen.json). */
const CONTENTS: Record<Area, Bereich[]> = {
  todo: ["todo", "aufbruch"],
  einkauf: ["einkauf", "dinner", "vorrat"],
  finanzen: ["finanzen"],
  freizeit: ["kino", "geschenke", "dates", "retro", "fitness"],
  kinder: ["kinder"],
};

/** Bereiche für dieses Konto, in fester Reihenfolge. */
export function availableAreas(groups: string[] = userGroups()): AreaInfo[] {
  return AREAS.filter((a) => CONTENTS[a.key].some((b) => darf(b, groups)));
}

export function defaultArea(groups: string[] = userGroups()): Area {
  return availableAreas(groups)[0]?.key ?? DEFAULT_AREA;
}

/** Ansichten, die seit Dezember 2026 im Bereich Freizeit stehen. Alte Links wie `#/todo/kino` landen dort. */
export const FREIZEIT_VIEWS = ["dates", "retro", "kino", "geschenke", "fitness"];

export function parseArea(hash: string, groups: string[] = userGroups()): Area {
  const [first, second] = hash.replace(/^#\/?/, "").split("/");
  const key = FREIZEIT_VIEWS.includes(second) ? "freizeit" : first;
  return availableAreas(groups).find((a) => a.key === key)?.key ?? defaultArea(groups);
}

export const areaHash = (area: Area) => `#/${area}`;
