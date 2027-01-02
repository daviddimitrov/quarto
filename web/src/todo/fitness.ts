/** Fachlogik Fitness ohne React: laufendes Training, Pause, nächster Satz und Verlauf je Übung. */

export interface Satz {
  kg: number;
  wdh: number;
}

/** Eine Übung im Plan. `kg` ist das Gewicht fürs nächste Training, das rechnet der Server nach jedem Training aus. */
export interface Uebung extends Satz {
  id: string;
  name: string;
  einstellung: string;
  saetze: number;
}

export interface Training {
  /** Beginn als `YYYY-MM-DDTHHMM`, zugleich die Kennung. */
  start: string;
  uebungen: { id: string; name: string; saetze: Satz[] }[];
}

export interface FitnessData {
  uebungen: Uebung[];
  trainings: Training[];
}

/** Übung im laufenden Training: `kg` und `wdh` sind die Werte für den nächsten Satz. */
export interface LaufUebung extends Uebung {
  ziel: number;
  fertig: Satz[];
}

/** Laufendes Training. Bleibt auf dem Gerät, bis es gespeichert ist, im Studio fehlt oft der Empfang. */
export interface Lauf {
  start: string;
  aktuell: number;
  uebungen: LaufUebung[];
  /** Ende der Pause in Millisekunden. */
  pauseBis: number | null;
}

export const KG_SCHRITT = 2.5;
export const PAUSE_STANDARD = 90;

const zwei = (n: number) => String(n).padStart(2, "0");

export function beginnen(plan: Uebung[], jetzt: Date): Lauf {
  const start = `${jetzt.getFullYear()}-${zwei(jetzt.getMonth() + 1)}-${zwei(jetzt.getDate())}T${zwei(jetzt.getHours())}${zwei(jetzt.getMinutes())}`;
  return { start, aktuell: 0, pauseBis: null, uebungen: plan.map((u) => ({ ...u, ziel: u.wdh, fertig: [] })) };
}

export const uebungFertig = (u: LaufUebung) => u.fertig.length >= u.saetze;
export const allesFertig = (l: Lauf) => l.uebungen.every(uebungFertig);

const aendern = (l: Lauf, patch: (u: LaufUebung) => Partial<LaufUebung>): LaufUebung[] => l.uebungen.map((u, i) => (i === l.aktuell ? { ...u, ...patch(u) } : u));

export const setzeWerte = (l: Lauf, werte: Partial<Satz>): Lauf => ({ ...l, uebungen: aendern(l, () => werte) });

/** Satz fertig: Pause läuft. War es der letzte der Übung, kommt die nächste mit offenen Sätzen. */
export function satzFertig(l: Lauf, jetzt: number, pause: number): Lauf {
  const uebungen = aendern(l, (u) => ({ fertig: [...u.fertig, { kg: u.kg, wdh: u.wdh }], wdh: u.ziel }));
  const n = uebungen.length;
  const reihe = Array.from({ length: n }, (_, i) => (l.aktuell + i) % n);
  const aktuell = reihe.find((i) => !uebungFertig(uebungen[i]));
  return { ...l, uebungen, aktuell: aktuell ?? l.aktuell, pauseBis: aktuell === undefined ? null : jetzt + pause * 1000 };
}

/** Fertigen Satz wieder öffnen, seine Werte stehen dann im Zähler. */
export function satzOeffnen(l: Lauf, nr: number): Lauf {
  return { ...l, pauseBis: null, uebungen: aendern(l, (u) => ({ ...u.fertig[nr], fertig: u.fertig.filter((_, i) => i !== nr) })) };
}

/** Was gespeichert wird: nur Übungen mit mindestens einem Satz. */
export const gemacht = (l: Lauf): Training["uebungen"] => l.uebungen.filter((u) => u.fertig.length).map((u) => ({ id: u.id, name: u.name, saetze: u.fertig }));

export const kgText = (kg: number) => kg.toLocaleString("de-DE", { maximumFractionDigits: 2 });

export const uhr = (sekunden: number) => `${Math.floor(sekunden / 60)}:${zwei(sekunden % 60)}`;

/** „27,5“ oder „27.5“ aus dem Eingabefeld, null bei Unsinn. */
export function leseZahl(text: string): number | null {
  const t = text.trim().replace(",", ".");
  return /^\d{1,3}(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}

export interface Punkt {
  start: string;
  wert: number;
  saetze: Satz[];
}

export interface Verlauf {
  id: string;
  name: string;
  /** Ohne Gewicht (Planke, Crunch) zählen die Wiederholungen. */
  einheit: "kg" | "Wdh.";
  punkte: Punkt[];
}

const hoechstes = (saetze: Satz[], feld: keyof Satz) => Math.max(...saetze.map((s) => s[feld]));

/** Verlauf je Übung, erst in der Reihenfolge des Plans, dann was nicht mehr im Plan steht. */
export function verlaeufe(data: FitnessData): Verlauf[] {
  const trainings = [...data.trainings].sort((a, b) => a.start.localeCompare(b.start));
  const namen = new Map(data.uebungen.map((u) => [u.id, u.name]));
  for (const t of trainings) for (const u of t.uebungen) if (!namen.has(u.id)) namen.set(u.id, u.name);
  return [...namen].flatMap(([id, name]) => {
    const roh = trainings.flatMap((t) => t.uebungen.filter((u) => u.id === id).map((u) => ({ start: t.start, saetze: u.saetze })));
    if (!roh.length) return [];
    const feld = roh.some((r) => hoechstes(r.saetze, "kg") > 0) ? "kg" : "wdh";
    return [{ id, name, einheit: feld === "kg" ? ("kg" as const) : ("Wdh." as const), punkte: roh.map((r) => ({ ...r, wert: hoechstes(r.saetze, feld) })) }];
  });
}

/** Zuletzt gemachte Sätze einer Übung. */
export const zuletzt = (data: FitnessData, id: string): Satz[] | null => verlaeufe(data).find((v) => v.id === id)?.punkte.at(-1)?.saetze ?? null;

/** „+15 kg“ seit dem ersten Mal, leer ohne Veränderung. */
export function seitAnfang(v: Verlauf): string {
  const diff = v.punkte[v.punkte.length - 1].wert - v.punkte[0].wert;
  return diff ? `${diff > 0 ? "+" : "−"}${kgText(Math.abs(diff))} ${v.einheit}` : "";
}

/** Übungen, die in diesem Training besser waren als je zuvor. Das erste Mal zählt nicht. */
export function bestwerte(data: FitnessData, start: string): number {
  return verlaeufe(data).filter((v) => {
    const vorher = v.punkte.filter((p) => p.start < start);
    const jetzt = v.punkte.find((p) => p.start === start);
    return !!jetzt && vorher.length > 0 && jetzt.wert > Math.max(...vorher.map((p) => p.wert));
  }).length;
}

/** „2. März“, in einem anderen Jahr mit Jahreszahl. */
export function tagText(start: string, jahr: number): string {
  const d = new Date(`${start.slice(0, 10)}T12:00`);
  return d.toLocaleDateString("de-DE", { day: "numeric", month: "short", ...(d.getFullYear() === jahr ? {} : { year: "numeric" }) });
}

/** Werte auf eine Zeichenfläche: x nach Nummer des Trainings, y von unten nach oben. Ein einzelner Punkt steht rechts. */
export function linie(werte: number[], breite: number, hoehe: number, rand: number): [number, number][] {
  const min = Math.min(...werte);
  const spanne = Math.max(...werte) - min;
  return werte.map((w, i) => [
    werte.length === 1 ? breite - rand : rand + (i * (breite - 2 * rand)) / (werte.length - 1),
    spanne ? hoehe - rand - ((w - min) / spanne) * (hoehe - 2 * rand) : hoehe / 2,
  ]);
}
