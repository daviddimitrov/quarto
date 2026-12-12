/** Reine Helfer für die Diagramme (getestet, ohne DOM). */

/** Reihenfolge = Stapel von unten nach oben = feste Farbreihenfolge. */
export const SERIES = [
  { id: "etf", color: "#338ced" },
  { id: "hohe_kante", color: "#e76624" },
  { id: "urlaub", color: "#00a888" },
  { id: "quatschgeld", color: "#d28e05" },
  { id: "elternzeit", color: "#e24d8b" },
  { id: "rosa", color: "#9b6cf6" },
  { id: "giro", color: "#0aac23" },
] as const;

export interface StackPoint {
  month: string;
  values: Record<string, number>;
  /** je Konto [unten, oben] */
  bands: Record<string, [number, number]>;
  total: number;
}

/**
 * Stapelt Kontostände je Monat. Fehlt ein Konto in einem Monat, gilt der
 * letzte bekannte Stand (Monate mit Teilerfassung sollen keine Löcher reißen).
 */
export function stack(rows: { month: string; balances: Record<string, number> }[], accounts: readonly string[]): StackPoint[] {
  const last: Record<string, number> = {};
  return [...rows]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((row) => {
      let base = 0;
      const values: Record<string, number> = {};
      const bands: Record<string, [number, number]> = {};
      for (const a of accounts) {
        if (row.balances[a] !== undefined) last[a] = row.balances[a];
        const v = Math.max(0, last[a] ?? 0);
        values[a] = v;
        bands[a] = [base, base + v];
        base += v;
      }
      return { month: row.month, values, bands, total: base };
    });
}

/** Runde Achsenwerte: 0 … ≥max in 1/2/2,5/5·10ⁿ-Schritten. */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const ticks = [];
  for (let v = 0; v < max + step; v += step) ticks.push(v);
  return ticks;
}

const SHORT = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

export function shortMonth(month: string): string {
  const [year, mon] = month.split("-");
  return `${SHORT[Number(mon) - 1]} ${year.slice(2)}`;
}

/** 12345 → "12 k", 1500 → "1,5 k" */
export function compact(value: number): string {
  if (Math.abs(value) < 1000) return String(Math.round(value));
  const k = value / 1000;
  return `${(Math.abs(k) >= 10 ? Math.round(k) : Math.round(k * 10) / 10).toLocaleString("de-DE")} k`;
}

/** Index des Punktes, der x am nächsten liegt. */
export function nearestIndex(x: number, xs: number[]): number {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
  return best;
}

/** Lineare Trendlinie (kleinste Quadrate) über die Gesamtwerte: [Start, Ende]. */
export function trend(values: number[]): [number, number] | null {
  const n = values.length;
  if (n < 2) return null;
  const mx = (n - 1) / 2;
  const my = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  values.forEach((y, x) => {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  });
  const slope = num / den;
  return [my - slope * mx, my + slope * (n - 1 - mx)];
}

const LETTERS = "JFMAMJJASOND";

/** Zwölf Balken je Jahr, Höhe relativ zum größten Ausschlag; Monate ohne Werte bleiben leer. */
export function yearBars(
  year: string,
  results: { month: string; bilanz: number }[],
): { month: string; label: string; value: number | null; share: number }[] {
  const max = Math.max(...results.map((r) => Math.abs(r.bilanz)), 1);
  const byMonth = new Map(results.map((r) => [r.month, r.bilanz]));
  return [...LETTERS].map((label, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const value = byMonth.get(month) ?? null;
    return { month, label, value, share: value === null ? 0 : Math.abs(value) / max };
  });
}
