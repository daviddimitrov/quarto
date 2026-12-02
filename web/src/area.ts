/** Die Hauptbereiche der App. Der aktive Bereich steht im URL-Hash, damit ein Reload dort bleibt. */

export const AREAS = [
  { key: "todo", label: "To-Do", icon: "bi-check2-square" },
  { key: "finanzen", label: "Finanzen", icon: "bi-wallet2" },
] as const;

export type Area = (typeof AREAS)[number]["key"];

// Bis To-Do portiert ist, startet die App in Finanzen
export const DEFAULT_AREA: Area = "finanzen";

export function parseArea(hash: string): Area {
  const key = hash.replace(/^#\/?/, "").split("/")[0];
  return AREAS.find((a) => a.key === key)?.key ?? DEFAULT_AREA;
}

export const areaHash = (area: Area) => `#/${area}`;

/** Die bisherige To-Do-App, solange To-Do noch nicht in der gemeinsamen App läuft. */
export const LEGACY_TODO_URL = "https://daviddimitrov.github.io/quarto/";
