/** Die Hauptbereiche der App. Der aktive Bereich steht im URL-Hash, damit ein Reload dort bleibt. */
import { darf, type Bereich } from "./rechte";
import { userGroups } from "./auth";

export const AREAS = [
  { key: "todo", label: "To-Do", icon: "bi-check2-square" },
  { key: "einkauf", label: "Einkauf", icon: "bi-cart3" },
  { key: "finanzen", label: "Finanzen", icon: "bi-wallet2" },
] as const;

export type Area = (typeof AREAS)[number]["key"];
type AreaInfo = { key: Area; label: string; icon: string };

export const DEFAULT_AREA: Area = "todo";

/** Ein Bereich der Navigation erscheint, sobald das Konto eine seiner Ansichten darf (rollen.json). */
const CONTENTS: Record<Area, Bereich[]> = {
  todo: ["todo", "aufbruch", "kino", "buecher", "geschenke"],
  einkauf: ["einkauf", "dinner", "vorrat"],
  finanzen: ["finanzen"],
};

/**
 * Bereiche für dieses Konto. Ohne To-Do-Aufgaben heißt der To-Do-Bereich „Freizeit“ (Kino & TV, Bücher, Geschenke)
 * und rückt hinter den Einkauf, der dann auch Startseite ist.
 */
export function availableAreas(groups: string[] = userGroups()): AreaInfo[] {
  const shown: AreaInfo[] = AREAS.filter((a) => CONTENTS[a.key].some((b) => darf(b, groups)));
  if (darf("todo", groups)) return shown;
  const freizeit = shown.filter((a) => a.key === "todo").map((a) => ({ ...a, label: "Freizeit", icon: "bi-film" }));
  return [...shown.filter((a) => a.key !== "todo"), ...freizeit];
}

export function defaultArea(groups: string[] = userGroups()): Area {
  return availableAreas(groups)[0]?.key ?? DEFAULT_AREA;
}

export function parseArea(hash: string, groups: string[] = userGroups()): Area {
  const key = hash.replace(/^#\/?/, "").split("/")[0];
  return availableAreas(groups).find((a) => a.key === key)?.key ?? defaultArea(groups);
}

export const areaHash = (area: Area) => `#/${area}`;
