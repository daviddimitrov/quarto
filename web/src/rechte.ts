/**
 * Welche Bereiche das angemeldete Konto sieht. Rollen sind Cognito-Gruppen, ihre Bereiche stehen in rollen.json im
 * Repo-Root (dieselbe Datei nutzen die APIs). Hier geht es nur um Navigation: Gesperrt wird auf dem Server.
 */
import rollenJson from "../../rollen.json";

import { userGroups } from "./auth";

export type Bereich = "todo" | "aufbruch" | "kino" | "geschenke" | "dates" | "retro" | "fitness" | "kinder" | "einkauf" | "dinner" | "vorrat" | "finanzen";

type Rollen = { rollen: Record<string, { bereiche: string[] }> };

/** null heißt: alles erlaubt (Konto ohne Rolle). Unbekannte Rollen dürfen nichts, wie auf dem Server. */
export function bereicheFuer(groups: string[], rollen: Rollen = rollenJson): Set<string> | null {
  if (groups.length === 0) return null;
  return new Set(groups.flatMap((g) => rollen.rollen[g]?.bereiche ?? []));
}

export function darf(bereich: Bereich, groups: string[] = userGroups()): boolean {
  const erlaubt = bereicheFuer(groups);
  return erlaubt === null || erlaubt.has(bereich);
}

/** Hat das Konto eine Rolle, also nicht alles? */
export function eingeschraenkt(groups: string[] = userGroups()): boolean {
  return bereicheFuer(groups) !== null;
}
