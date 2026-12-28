/** Einstellungsseiten aller Bereiche: Logik ohne React. Bausteine stehen in Einstellungsliste.tsx. */

/** Unterseite aus dem Hash: `#/todo/konto/zeit` → „zeit“, auf der Liste leer. */
export const unterseite = (hash: string): string => hash.split("/")[3] ?? "";

/** Nächster Fünferschritt nach oben oder unten, innerhalb der Grenzen. Aus 17 wird 20 oder 15. */
export function schritt(wert: number, richtung: 1 | -1, min: number, max: number, weite = 5): number {
  const next = richtung > 0 ? (Math.floor(wert / weite) + 1) * weite : (Math.ceil(wert / weite) - 1) * weite;
  return Math.min(max, Math.max(min, next));
}

/**
 * Speichert jede Änderung sofort, eine nach der anderen, damit nie ein älterer Stand den neueren überholt.
 * Scheitert die letzte, gilt wieder der zuletzt gespeicherte Stand.
 */
export class SofortSpeicher<T extends object> {
  private ziel: T;
  private sicher: T;
  private kette: Promise<unknown> = Promise.resolve();

  constructor(
    start: T,
    private readonly sichern: (wert: T) => Promise<unknown>,
    private readonly zeigen: (wert: T) => void,
  ) {
    this.ziel = this.sicher = start;
  }

  aendern(patch: Partial<T>): Promise<void> {
    const next = { ...this.ziel, ...patch };
    this.ziel = next;
    this.zeigen(next);
    const lauf = this.kette.then(async () => {
      try {
        await this.sichern(next);
        this.sicher = next;
      } catch (e) {
        if (this.ziel === next) {
          this.ziel = this.sicher;
          this.zeigen(this.sicher);
        }
        throw e;
      }
    });
    this.kette = lauf.catch(() => undefined);
    return lauf;
  }
}
