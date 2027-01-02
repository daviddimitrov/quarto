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

/** Gerundet auf die passende Einheit: 5d, ab 7 Tagen 2w, ab 30 Tagen 7m, ab knapp 12 Monaten 1y. Überfällig mit Minus. */
export function spanText(days: number): string {
  const n = Math.abs(days);
  const sign = days < 0 ? "-" : "";
  if (n < 7) return `${sign}${n}d`;
  if (n < 30) return `${sign}${Math.round(n / 7)}w`;
  const months = Math.round(n / 30.44);
  return months < 12 ? `${sign}${months}m` : `${sign}${Math.round(n / 365.25)}y`;
}

/** Kurz für schmale Zeilen: heute, morgen, gestern, in 5d, in 2w, -3d. */
export function shortDays(days: number): string {
  if (days === 0) return "heute";
  if (days === 1) return "morgen";
  if (days === -1) return "gestern";
  return days > 1 ? `in ${spanText(days)}` : spanText(days);
}

/** Wie lange her, ausgeschrieben mit den Grenzen von spanText: heute, gestern, vor 3 Tagen, vor 1 Woche, vor 2 Jahren. */
export function agoText(days: number): string {
  if (days <= 0) return "heute";
  if (days === 1) return "gestern";
  const span = spanText(days);
  const n = Number.parseInt(span, 10);
  const [one, many] = { d: ["Tag", "Tagen"], w: ["Woche", "Wochen"], m: ["Monat", "Monaten"], y: ["Jahr", "Jahren"] }[span.slice(-1)] as [string, string];
  return `vor ${n} ${n === 1 ? one : many}`;
}

const dayFormat = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short" });

/** „Do., 3. Dez.“ für Kopfzeile und Urlaubshinweis. */
export function formatDay(date: Date): string {
  return dayFormat.format(date);
}

/** „Freitag, 8. Januar“, in einem anderen Jahr mit Jahreszahl. */
export function langerTag(iso: string, now: number = Date.now()): string {
  const d = parseIso(iso);
  const jahr = d.getFullYear() === startOfToday(now).getFullYear() ? undefined : "numeric";
  return d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: jahr });
}

export function parseIso(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

const WEEKDAY_SHORT: Record<string, number> = { so: 0, mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6 };

/** „Diagramm bis fr“ → { name: "Diagramm", deadline: "2026-12-04" }. Das letzte „ bis “ trennt Name und Termin. */
export function parseDeadline(text: string, now: number = Date.now()): { name: string; deadline: string | null } {
  const cut = text.toLowerCase().lastIndexOf(" bis ");
  const name = cut > 0 ? text.slice(0, cut).trim() : "";
  const when = cut > 0 ? text.slice(cut + 5).trim().toLowerCase() : "";
  if (!name || !when) return { name: text, deadline: null };
  const today = startOfToday(now);
  let d: Date | null = null;
  if (when === "heute") d = today;
  else if (when === "morgen") d = addDays(today, 1);
  else if (when === "übermorgen") d = addDays(today, 2);
  else if (/^[a-zäöü]+$/.test(when) && WEEKDAY_SHORT[when.slice(0, 2)] !== undefined) {
    d = addDays(today, (WEEKDAY_SHORT[when.slice(0, 2)] - today.getDay() + 7) % 7);
  } else {
    const dm = /^(\d{1,2})\.(\d{1,2})\.?(\d{2}|\d{4})?$/.exec(when);
    if (dm) {
      let year = today.getFullYear();
      if (dm[3]) year = Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]);
      d = new Date(year, Number(dm[2]) - 1, Number(dm[1]));
      if (!dm[3] && d < today) d.setFullYear(year + 1);
    }
  }
  if (!d || Number.isNaN(d.getTime())) return { name: text, deadline: null };
  return { name, deadline: isoDate(d) };
}
