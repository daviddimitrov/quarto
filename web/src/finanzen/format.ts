const eurFormat = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const eurRound = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

const thousands = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

/** Kurze Beträge („68,5 k €“) für den schnellen Blick. Die App schaltet das pro Ansicht, im Abschluss nie. */
let short = false;
export function setShortAmounts(on: boolean): void {
  short = on;
}

export function eur(value: number | null | undefined, round = false): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "–";
  if (short && Math.abs(value) >= 1000) return `${thousands.format(value / 1000)}\u00a0k\u00a0€`;
  return (round ? eurRound : eurFormat).format(value);
}

export function signed(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  return (value > 0 ? "+" : "") + eur(value, true);
}

export function percent(value: number): string {
  return `${Math.round(value * 100)} %`;
}

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

export function monthLabel(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  return `${MONTHS[mon - 1]} ${year}`;
}

/** „Nov. 2026“ für die schmale Kopfzeile. */
export function monthShort(month: string): string {
  return new Date(`${month}-01T00:00`).toLocaleDateString("de-DE", { month: "short", year: "numeric" });
}

export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-").map(Number);
  const index = year * 12 + (mon - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Der Abschluss gilt immer dem Vormonat: am 1.12. wird der November abgeschlossen. */
export function monthToClose(today: Date): string {
  const current = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  return shiftMonth(current, -1);
}

/** Eingabefeld → Zahl; akzeptiert deutsches Komma. Leer → null. */
export function parseAmount(input: string): number | null {
  const cleaned = input.trim().replace(/\s|€/g, "");
  if (cleaned === "") return null;
  const thousandsOnly = /^-?\d{1,3}(\.\d{3})+$/.test(cleaned);
  const normalized =
    cleaned.includes(",") || thousandsOnly ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .split(/[^a-z0-9]/)
    .filter(Boolean)
    .join("-")
    .slice(0, 64);
}
