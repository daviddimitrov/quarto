/** Datumslogik wie in der bisherigen App: Der Tag endet erst um 2 Uhr (DAY_START_HOUR im Backend). */

export const DAY_START_HOUR = 2;

export function startOfToday(now: number = Date.now()): Date {
  const d = new Date(now - DAY_START_HOUR * 3_600_000);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Tage von heute bis zum Datum, negativ = überfällig. */
export function daysUntil(iso: string, now: number = Date.now()): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round((new Date(y, m - 1, d).getTime() - startOfToday(now).getTime()) / 86_400_000);
}

/** Kurz für schmale Zeilen: heute, morgen, gestern, in 5d, -3d. */
export function shortDays(days: number): string {
  if (days === 0) return "heute";
  if (days === 1) return "morgen";
  if (days === -1) return "gestern";
  return days > 1 ? `in ${days}d` : `${days}d`;
}

const dayFormat = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short" });

/** „Do., 3. Dez.“ für Kopfzeile und Urlaubshinweis. */
export function formatDay(date: Date): string {
  return dayFormat.format(date);
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}
