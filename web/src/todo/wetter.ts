/** Wetter für „Morgen planen“ von Open-Meteo. Der Browser fragt selbst: das kostenlose Kontingent gilt je IP, und die der Lambdas teilen sich viele. */

export type Ort = { name: string; lat: number; lon: number };
export type Wetter = { icon: string; min: number; max: number; text: string };

type Stunden = { time: string[]; temperature_2m: number[]; precipitation_probability: (number | null)[]; weather_code: number[] };
type Treffer = { name: string; latitude: number; longitude: number; admin1?: string; country?: string; country_code?: string };

/** Nur die wachen Stunden zählen, Regen um 3 Uhr nachts stört niemanden. */
const VON = 6;
const BIS = 22;
const REGEN_AB_PROZENT = 50;

async function holen<T>(url: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  return (await res.json()) as T;
}

/** WMO-Wettercode, siehe open-meteo.com/en/docs */
function himmel(code: number): [text: string, icon: string] {
  if (code <= 1) return ["sonnig", "bi-sun"];
  if (code === 2) return ["leicht bewölkt", "bi-cloud-sun"];
  if (code === 45 || code === 48) return ["neblig", "bi-cloud-fog2"];
  return ["bewölkt", "bi-clouds"];
}

function niederschlag(code: number): [text: string, icon: string] {
  if (code >= 95) return ["Gewitter", "bi-cloud-lightning-rain"];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ["Schnee", "bi-cloud-snow"];
  return ["Regen", "bi-cloud-rain"];
}

/** Ein Satz für den Tag: wann es nass wird, sonst wie der Himmel meistens aussieht. Gewitter geht vor. */
export function zusammenfassen(s: Stunden): Wetter | null {
  const stunden = s.time
    .map((t, i) => ({ h: Number(t.slice(11, 13)), grad: s.temperature_2m[i], prozent: s.precipitation_probability[i] ?? 0, code: s.weather_code[i] }))
    .filter((x) => x.h >= VON && x.h <= BIS);
  if (!stunden.length) return null;
  const grad = stunden.map((x) => x.grad);
  const spanne = { min: Math.round(Math.min(...grad)), max: Math.round(Math.max(...grad)) };
  const nass = stunden.filter((x) => x.prozent >= REGEN_AB_PROZENT);
  const erste = nass.find((x) => x.code >= 95) ?? nass[0];
  if (erste) {
    const [text, icon] = niederschlag(erste.code);
    return { ...spanne, icon, text: `${text} ab ${erste.h} Uhr` };
  }
  const arten = stunden.map((x) => himmel(x.code));
  const anzahl = (text: string) => arten.filter((a) => a[0] === text).length;
  const [text, icon] = arten.reduce((a, b) => (anzahl(b[0]) > anzahl(a[0]) ? b : a));
  return { ...spanne, icon, text };
}

/** „2 bis 6°“, bei gleichen Werten nur „6°“ */
export const gradText = (w: Wetter) => (w.min === w.max ? `${w.max}°` : `${w.min} bis ${w.max}°`);

export async function wetterAm(ort: Ort, datum: string): Promise<Wetter | null> {
  const daten = await holen<{ hourly: Stunden }>("https://api.open-meteo.com/v1/forecast", {
    latitude: String(ort.lat),
    longitude: String(ort.lon),
    hourly: "temperature_2m,precipitation_probability,weather_code",
    timezone: "auto",
    start_date: datum,
    end_date: datum,
  });
  return zusammenfassen(daten.hourly);
}

/** Orte zum Auswählen, deutsche zuerst. Der Name trägt Bundesland oder Land, damit gleichnamige unterscheidbar sind. */
export async function orteSuchen(text: string): Promise<Ort[]> {
  const daten = await holen<{ results?: Treffer[] }>("https://geocoding-api.open-meteo.com/v1/search", { name: text, count: "20", language: "de" });
  const treffer = daten.results ?? [];
  const deutsch = (t: Treffer) => t.country_code === "DE";
  return [...treffer.filter(deutsch), ...treffer.filter((t) => !deutsch(t))].slice(0, 6).map((t) => ({
    name: [t.name, t.admin1 === t.name ? null : t.admin1, deutsch(t) ? null : t.country].filter(Boolean).join(", "),
    lat: t.latitude,
    lon: t.longitude,
  }));
}
