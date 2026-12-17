/** Als App vom Home-Bildschirm füllt die Seite den ganzen Bildschirm. Fehlt unten ein Streifen, hängt die Ansicht. */
export function viewportStuck(standalone: boolean, inner: number, screenLong: number, screenShort: number, portrait: boolean): boolean {
  return standalone && (portrait ? screenLong : screenShort) - inner > 4;
}
