/** Die Hauptbereiche der App. Der aktive Bereich steht im URL-Hash, damit ein Reload dort bleibt. */

export const AREAS = [
  { key: "todo", label: "To-Do", icon: "bi-check2-square" },
  { key: "einkauf", label: "Einkauf", icon: "bi-cart3" },
  { key: "finanzen", label: "Finanzen", icon: "bi-wallet2" },
] as const;

export type Area = (typeof AREAS)[number]["key"];

export const DEFAULT_AREA: Area = "todo";

export function parseArea(hash: string): Area {
  const key = hash.replace(/^#\/?/, "").split("/")[0];
  return AREAS.find((a) => a.key === key)?.key ?? DEFAULT_AREA;
}

export const areaHash = (area: Area) => `#/${area}`;
