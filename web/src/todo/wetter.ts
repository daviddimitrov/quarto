/** Wetter für „Morgen planen“ und „Planen“ von Open-Meteo. Der Browser fragt selbst: Das kostenlose Kontingent gilt je IP, und die der Lambdas teilen sich viele. */

export type Ort = { name: string; lat: number; lon: number };
export type Art = "sonne" | "heiter" | "wolken" | "nebel" | "regen" | "schnee" | "gewitter";
export type Teil = { name: string; art: Art; grad: number; prozent: number };
/** `art` gilt für den ganzen Tag und malt den Himmel, `teile` sind die drei Tageszeiten. */
export type Wetter = { art: Art; teile: Teil[] };

type Stunden = { time: string[]; temperature_2m: number[]; precipitation_probability: (number | null)[]; weather_code: number[] };
type Treffer = { name: string; latitude: number; longitude: number; admin1?: string; admin3?: string; country?: string; country_code?: string };

/** Name und Symbol je Wetterlage */
export const ARTEN: Record<Art, [text: string, icon: string]> = {
  sonne: ["Sonnig", "bi-sun"],
  heiter: ["Leicht bewölkt", "bi-cloud-sun"],
  wolken: ["Bewölkt", "bi-clouds"],
  nebel: ["Neblig", "bi-cloud-fog2"],
  regen: ["Regen", "bi-cloud-rain"],
  schnee: ["Schnee", "bi-cloud-snow"],
  gewitter: ["Gewitter", "bi-cloud-lightning-rain"],
};

/** Erste und letzte Stunde. Die Nacht zählt nicht, Regen um 3 Uhr stört niemanden. */
const TEILE: [name: string, von: number, bis: number][] = [
  ["Morgens", 6, 11],
  ["Mittags", 12, 17],
  ["Abends", 18, 22],
];
const NASS_AB_PROZENT = 50;

type Stunde = { h: number; grad: number; prozent: number; code: number };

/** WMO-Wettercodes, siehe open-meteo.com/en/docs */
function himmel(code: number): Art {
  if (code <= 1) return "sonne";
  if (code === 2) return "heiter";
  return code === 45 || code === 48 ? "nebel" : "wolken";
}

function niederschlag(code: number): Art {
  if (code >= 95) return "gewitter";
  return (code >= 71 && code <= 77) || code === 85 || code === 86 ? "schnee" : "regen";
}

/** Nasses geht vor, Gewitter zuerst. Sonst gilt, was am längsten bleibt. */
function artVon(stunden: Stunde[]): Art {
  const nass = stunden.filter((s) => s.prozent >= NASS_AB_PROZENT).map((s) => niederschlag(s.code));
  if (nass.length) return (["gewitter", "schnee"] as const).find((a) => nass.includes(a)) ?? "regen";
  const arten = stunden.map((s) => himmel(s.code));
  const anzahl = (art: Art) => arten.filter((a) => a === art).length;
  return arten.reduce((a, b) => (anzahl(b) > anzahl(a) ? b : a), arten[0]);
}

/** Ab Stunde `ab`, ganz vergangene Tageszeiten fallen weg. */
export function zusammenfassen(s: Stunden, ab = 0): Wetter {
  const alle = s.time.map((t, i) => ({ h: Number(t.slice(11, 13)), grad: s.temperature_2m[i], prozent: s.precipitation_probability[i] ?? 0, code: s.weather_code[i] }));
  const zwischen = (von: number, bis: number) => alle.filter((x) => x.h >= Math.max(von, ab) && x.h <= bis);
  return {
    art: artVon(zwischen(6, 22)),
    teile: TEILE.filter(([, , bis]) => bis >= ab).map(([name, von, bis]) => {
      const stunden = zwischen(von, bis);
      return {
        name,
        art: artVon(stunden),
        // „+ 0“ macht aus -0 eine 0
        grad: Math.round(stunden.reduce((sum, x) => sum + x.grad, 0) / stunden.length) + 0,
        prozent: Math.max(...stunden.map((x) => x.prozent)),
      };
    }),
  };
}

async function holen<T>(url: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  return (await res.json()) as T;
}

export async function wetterAm(ort: Pick<Ort, "lat" | "lon">, datum: string, ab = 0): Promise<Wetter> {
  const daten = await holen<{ hourly: Stunden }>("https://api.open-meteo.com/v1/forecast", {
    latitude: String(ort.lat),
    longitude: String(ort.lon),
    hourly: "temperature_2m,precipitation_probability,weather_code",
    timezone: "auto",
    start_date: datum,
    end_date: datum,
  });
  return zusammenfassen(daten.hourly, ab);
}

/** Orte zum Auswählen, deutsche zuerst. Bundesland oder Land steht dabei, bei Gleichnamigen auch der Landkreis. */
export async function orteSuchen(text: string): Promise<Ort[]> {
  const daten = await holen<{ results?: Treffer[] }>("https://geocoding-api.open-meteo.com/v1/search", { name: text, count: "20", language: "de" });
  const treffer = daten.results ?? [];
  const deutsch = (t: Treffer) => t.country_code === "DE";
  const doppelt = (t: Treffer) => treffer.filter((x) => x.name === t.name && x.admin1 === t.admin1).length > 1;
  return [...treffer.filter(deutsch), ...treffer.filter((t) => !deutsch(t))].slice(0, 8).map((t) => ({
    name: [t.name, doppelt(t) && t.admin3, t.admin1 !== t.name && t.admin1, !deutsch(t) && t.country].filter(Boolean).join(", "),
    lat: t.latitude,
    lon: t.longitude,
  }));
}
