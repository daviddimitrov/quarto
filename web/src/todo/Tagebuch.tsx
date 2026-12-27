import { useState } from "react";

import { errorText, type TodoApi } from "./api";
import { formatDay, parseIso } from "./dates";
import { Sheet } from "./Gluecksmomente";
import { shareFile } from "../finanzen/snapshot";
import type { TodoStore } from "./store";
import { auswertung, fehlend, FELDER, fertig, naechste, sichtbar, tageText, type Tagebuch, type Werte } from "./tagebuch";
import { pdf } from "./tagebuchPdf";
import "./tagebuch.css";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";
/** So lange leuchtet die Antwort, bevor die nächste Frage kommt. */
const ANTWORT_MS = 220;

/** To-do in Heute. Öffnet die Fragen. */
export function TagebuchKarte({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="tb-karte" onClick={onOpen}>
      <i className="bi bi-journal-medical" />
      <span>
        <strong>Tagebuch</strong>
        <small>Kurz antippen, wie der Tag war</small>
      </span>
      <i className="bi bi-chevron-right" />
    </button>
  );
}

/** Frage für Frage im Vollbild. Die letzte Antwort speichert. */
export function TagebuchSheet({ tagebuch, datum, api, store, onClose }: { tagebuch: Tagebuch; datum: string; api: TodoApi; store: TodoStore; onClose: () => void }) {
  const [werte, setWerte] = useState<Werte>(() => tagebuch.eintraege.find((e) => e.datum === datum)?.werte ?? {});
  const [key, setKey] = useState(FELDER[0].key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const felder = sichtbar(werte);
  const nr = felder.findIndex((f) => f.key === key);
  const feld = felder[nr];
  const alles = fertig(werte);

  const save = async (w: Werte) => {
    setBusy(true);
    setError(null);
    try {
      store.setTagebuch(await api.saveTagebuch(datum, w));
      onClose();
    } catch (e) {
      setError(errorText(e, NO_NET));
      setBusy(false);
    }
  };
  const antworten = (option: string) => {
    const neu = { ...werte, [key]: option };
    setWerte(neu);
    setBusy(true);
    setTimeout(() => {
      const weiter = naechste(neu, key);
      const komplett = fertig(neu);
      if (!weiter && komplett) return void save(komplett);
      setBusy(false);
      if (weiter) setKey(weiter);
    }, ANTWORT_MS);
  };

  return (
    <Sheet label="Tagebuch" className="tb-sheet" onClose={onClose}>
      <p className="tb-tag">{datum === tagebuch.heute ? "Heute" : formatDay(parseIso(datum))}</p>
      <div className="tb-schritte" aria-hidden="true">
        {felder.map((f) => (
          <i key={f.key} className={f.key === key ? "jetzt" : werte[f.key] ? "on" : ""} />
        ))}
      </div>
      <section className="tb-frage" key={key}>
        <i className={`bi ${feld.icon}`} />
        <h2 aria-live="polite">{feld.frage}</h2>
        <div className="tb-optionen">
          {feld.optionen.map((o) => (
            <button key={o} type="button" className={werte[key] === o ? "on" : ""} aria-pressed={werte[key] === o} disabled={busy} onClick={() => antworten(o)}>
              {o}
            </button>
          ))}
        </div>
      </section>
      <div className="tb-nav">
        <button type="button" disabled={busy || nr === 0} onClick={() => setKey(felder[nr - 1].key)}>
          <i className="bi bi-chevron-left" /> Zurück
        </button>
        <span className="mono muted">
          {nr + 1} von {felder.length}
        </span>
        <button type="button" disabled={busy || !werte[key] || nr === felder.length - 1} onClick={() => setKey(felder[nr + 1].key)}>
          Weiter <i className="bi bi-chevron-right" />
        </button>
      </div>
      {error && (
        <p className="gm-error" role="alert">
          {error}
        </p>
      )}
      {alles && (
        <button type="button" className="tb-knopf" disabled={busy} onClick={() => void save(alles)}>
          Speichern
        </button>
      )}
    </Sheet>
  );
}

/** Seite im Menü: nachtragen, Auswertung je Dosis, alle Tage, PDF. */
export function TagebuchSeite({ tagebuch, api, store }: { tagebuch: Tagebuch; api: TodoApi; store: TodoStore }) {
  const [datum, setDatum] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const offen = fehlend(tagebuch);
  const versuche = async (tun: () => Promise<unknown>, text: string) => {
    setError(null);
    try {
      await tun();
    } catch (e) {
      setError(errorText(e, text));
    }
  };

  return (
    <div className="tb">
      {offen.length > 0 && (
        <section className="tb-block">
          <h3>Noch offen</h3>
          <div className="tb-tage">
            {offen.map((d) => (
              <button key={d} type="button" onClick={() => setDatum(d)}>
                {d === tagebuch.heute ? "Heute" : formatDay(parseIso(d))}
              </button>
            ))}
          </div>
        </section>
      )}
      {tagebuch.eintraege.length === 0 && offen.length === 0 && <p className="muted">Los geht es am {formatDay(parseIso(tagebuch.start))}</p>}
      {tagebuch.eintraege.length > 0 && (
        <>
          <button type="button" className="tb-knopf" onClick={() => void versuche(() => shareFile(pdf(tagebuch)), "Das PDF ließ sich nicht teilen.")}>
            <i className="bi bi-file-earmark-pdf" /> Als PDF teilen
          </button>
          {auswertung(tagebuch.eintraege).map((b) => (
            <section key={b.dosis} className="tb-block">
              <h3>
                {b.dosis} <span className="mono">{tageText(b.tage)}</span>
              </h3>
              <dl>
                {b.zeilen.map((z) => (
                  <div key={z.label}>
                    <dt>{z.label}</dt>
                    <dd>{z.text}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <section className="tb-block">
            <h3>Alle Tage</h3>
            <div className="tb-tabelle">
              <table>
                <thead>
                  <tr>
                    <th>Tag</th>
                    {FELDER.map((f) => (
                      <th key={f.key}>{f.kurz}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tagebuch.eintraege.map((e) => (
                    <tr key={e.datum}>
                      <td>
                        <button type="button" aria-label={`${formatDay(parseIso(e.datum))} ändern`} onClick={() => setDatum(e.datum)}>
                          {formatDay(parseIso(e.datum))}
                        </button>
                      </td>
                      {FELDER.map((f) => (
                        <td key={f.key}>{e.werte[f.key] ?? "–"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">Tag antippen zum Ändern.</p>
          </section>
        </>
      )}
      {error && (
        <p className="gm-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="tb-aus" onClick={() => void versuche(async () => store.setTagebuch(await api.tagebuchAus(!tagebuch.aus)), NO_NET)}>
        {tagebuch.aus ? "Tägliches To-do einschalten" : "Tägliches To-do ausschalten"}
      </button>
      {datum && <TagebuchSheet key={datum} tagebuch={tagebuch} datum={datum} api={api} store={store} onClose={() => setDatum(null)} />}
    </div>
  );
}
