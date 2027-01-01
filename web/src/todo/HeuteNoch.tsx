import { useEffect, useState } from "react";

import type { TodoApi } from "./api";
import { isoDate, startOfToday } from "./dates";
import { nochOffen, uhr, type Termine } from "./morgen";
import { ARTEN, wetterAm, type Ort, type Wetter } from "./wetter";

/** Oben in Planen: Wetter und Termine von heute, nur was noch kommt. Ist nichts mehr übrig, steht hier nichts. */
export function HeuteNoch({ api, ort }: { api: TodoApi; ort?: Ort | null }) {
  const [now, setNow] = useState(Date.now);
  // Neu holen, sobald die App wieder vorn ist
  const [geholt, setGeholt] = useState(0);
  const [wetter, setWetter] = useState<Wetter | null>(null);
  const [termine, setTermine] = useState<Termine | null>(null);
  // Einzeln, weil jedes Laden des Profils ein neues Objekt bringt und sonst jede Minute neu geholt würde
  const { lat, lon } = ort ?? {};
  const datum = isoDate(startOfToday(now));
  // Nach Mitternacht läuft der Tag bis 2 Uhr weiter, sein Wetter ist aber vorbei
  const stunde = isoDate(new Date(now)) === datum ? new Date(now).getHours() : 24;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const onVisible = () => {
      if (document.hidden) return;
      setNow(Date.now());
      setGeholt((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    let aktuell = true;
    const setzen = (w: Wetter | null) => aktuell && setWetter(w);
    if (lat !== undefined && lon !== undefined) wetterAm({ lat, lon }, datum, stunde).then(setzen, () => setzen(null));
    else setzen(null);
    return () => {
      aktuell = false;
    };
  }, [lat, lon, datum, stunde]);

  useEffect(() => {
    let aktuell = true;
    const setzen = (t: Termine) => aktuell && setTermine(t);
    api.termine("heute").then(setzen, () => setzen({ termine: [], fehler: true }));
    return () => {
      aktuell = false;
    };
  }, [api, datum, geholt]);

  const teile = wetter?.teile ?? [];
  const offen = nochOffen(termine?.termine ?? [], now);
  if (!teile.length && !offen.length && !termine?.fehler) return null;
  return (
    <div className="heute-noch">
      {teile.length > 0 && (
        <ul className="hn-wetter" aria-label="Wetter heute">
          {teile.map((t) => (
            <li key={t.name}>
              <i className={`bi ${ARTEN[t.art][1]}`} role="img" aria-label={ARTEN[t.art][0]} />
              {t.name} <b>{t.grad}°</b>
            </li>
          ))}
        </ul>
      )}
      {(offen.length > 0 || termine?.fehler) && (
        <ul className="hn-termine" aria-label="Termine heute">
          {offen.map((t, i) => (
            <li key={i} className={t.wer ? "termin anderer" : "termin"} title={t.wer ?? undefined}>
              <span className="hn-zeit">{t.von ? uhr(t.von) : <i className="bi bi-calendar4" role="img" aria-label="Ganztägig" />}</span>
              <span className="hn-name">{t.name}</span>
            </li>
          ))}
          {termine?.fehler && <li>Kalender offline</li>}
        </ul>
      )}
    </div>
  );
}
