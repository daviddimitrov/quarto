import { useState } from "react";

import { errorText, type TodoApi } from "./api";
import { formatDay, parseIso } from "./dates";
import { Sheet } from "./Gluecksmomente";
import { shareFile } from "../finanzen/snapshot";
import type { TodoStore } from "./store";
import { auswertung, BEWERTET, fehlend, FELDER, fertig, naechste, NICHTS, sichtbar, STUFEN, tageText, umgeschaltet, vergleich, verlauf, type Eintrag, type Feld, type Tagebuch, type Werte } from "./tagebuch";
import { pdf } from "./tagebuchPdf";
import "./tagebuch.css";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";
/** So lange leuchtet die Antwort, bevor die nächste Frage kommt. */
const ANTWORT_MS = 220;

/** To-do in Heute. Öffnet die Fragen. */
export function TagebuchKarte({ name = "Tagebuch", text = "Kurz antippen, wie der Tag war", icon = "bi-journal-medical", onOpen }: { name?: string; text?: string; icon?: string; onOpen: () => void }) {
  return (
    <button type="button" className="tb-karte" onClick={onOpen}>
      <i className={`bi ${icon}`} />
      <span>
        <strong>{name}</strong>
        <small>{text}</small>
      </span>
      <i className="bi bi-chevron-right" />
    </button>
  );
}

export function TagebuchSheet({ tagebuch, datum, api, store, onClose }: { tagebuch: Tagebuch; datum: string; api: TodoApi; store: TodoStore; onClose: () => void }) {
  return <FragenSheet label="Tagebuch" stand={tagebuch} datum={datum} felderFuer={sichtbar} onSave={async (w) => store.setTagebuch(await api.saveTagebuch(datum, w))} onClose={onClose} />;
}

/** Frage für Frage im Vollbild. Die letzte Antwort speichert. Auch fürs Bauchtagebuch. */
export function FragenSheet({ label, stand, datum, felderFuer, onSave, onClose }: { label: string; stand: Pick<Tagebuch, "heute" | "eintraege">; datum: string; felderFuer: (werte: Werte) => Feld[]; onSave: (werte: Werte) => Promise<void>; onClose: () => void }) {
  const [werte, setWerte] = useState<Werte>(() => stand.eintraege.find((e) => e.datum === datum)?.werte ?? {});
  const [key, setKey] = useState(() => felderFuer({})[0].key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const felder = felderFuer(werte);
  const nr = felder.findIndex((f) => f.key === key);
  const feld = felder[nr];
  const alles = fertig(werte, felder);

  const save = async (w: Werte) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(w);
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
      const weiter = naechste(neu, key, felderFuer(neu));
      const komplett = fertig(neu, felderFuer(neu));
      if (!weiter && komplett) return void save(komplett);
      setBusy(false);
      if (weiter) setKey(weiter);
    }, ANTWORT_MS);
  };

  return (
    <Sheet label={label} className="tb-sheet" onClose={onClose}>
      <p className="tb-tag">{datum === stand.heute ? "Heute" : formatDay(parseIso(datum))}</p>
      <div className="tb-schritte" aria-hidden="true">
        {felder.map((f) => (
          <i key={f.key} className={f.key === key ? "jetzt" : werte[f.key] ? "on" : ""} />
        ))}
      </div>
      <section className="tb-frage" key={key}>
        <i className={`bi ${feld.icon}`} />
        <h2 aria-live="polite">{feld.frage}</h2>
        {feld.hinweis && <p className="tb-hinweis">{feld.hinweis}</p>}
        <div className={feld.mehrfach ? "tb-mehrfach" : "tb-optionen"}>
          {feld.optionen.map((o) => {
            const an = feld.mehrfach ? !!werte[key]?.split(", ").includes(o) : werte[key] === o;
            return (
              <button key={o} type="button" className={an ? "on" : ""} aria-pressed={an} disabled={busy} onClick={() => (feld.mehrfach ? setWerte({ ...werte, [key]: umgeschaltet(feld, werte[key], o) }) : antworten(o))}>
                {o}
              </button>
            );
          })}
        </div>
        {feld.mehrfach && (
          <button type="button" className="tb-knopf" disabled={busy} onClick={() => antworten(werte[key] ?? NICHTS)}>
            {(werte[key] ?? NICHTS) === NICHTS ? "Nichts davon" : "Weiter"}
          </button>
        )}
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

/** Tage ohne Eintrag zum Nachtragen. */
export function OffeneTage({ tage, heute, onPick }: { tage: string[]; heute: string; onPick: (datum: string) => void }) {
  if (!tage.length) return null;
  return (
    <section className="tb-block">
      <h3>Noch offen</h3>
      <div className="tb-tage">
        {tage.map((d) => (
          <button key={d} type="button" onClick={() => onPick(d)}>
            {d === heute ? "Heute" : formatDay(parseIso(d))}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Alle Einträge, der Tag öffnet die Fragen zum Ändern. */
export function TageTabelle({ felder, eintraege, onPick }: { felder: Feld[]; eintraege: Eintrag[]; onPick: (datum: string) => void }) {
  return (
    <>
      <div className="tb-tabelle">
        <table>
          <thead>
            <tr>
              <th>Tag</th>
              {felder.map((f) => (
                <th key={f.key}>{f.kurz}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {eintraege.map((e) => (
              <tr key={e.datum}>
                <td>
                  <button type="button" aria-label={`${formatDay(parseIso(e.datum))} ändern`} onClick={() => onPick(e.datum)}>
                    {formatDay(parseIso(e.datum))}
                  </button>
                </td>
                {felder.map((f) => (
                  <td key={f.key}>{e.werte[f.key] ?? "–"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Tag antippen zum Ändern.</p>
    </>
  );
}

function Legende() {
  return (
    <div className="tb-legende">
      {STUFEN.map((s, i) => (
        <span key={s}>
          <i className={`tb-s${i}`} />
          {s}
        </span>
      ))}
    </div>
  );
}

/** Dosisvergleich als Balken je Feld, darunter jeder Tag als Spalte. Dieselben Werte stehen als Text in den Blöcken und der Tabelle. */
function Diagramme({ eintraege }: { eintraege: Eintrag[] }) {
  return (
    <>
      <section className="tb-block">
        <h3>
          Dosisvergleich <span className="mono">Tage</span>
        </h3>
        <Legende />
        {vergleich(eintraege).map((v) => (
          <div key={v.feld.key} className="tb-feld">
            <strong>{v.feld.label}</strong>
            {v.zeilen.map((z) => (
              <div key={z.dosis} className="tb-zeile" role="img" aria-label={`${z.dosis}: ${z.anzahl.map((n, i) => `${v.feld.optionen[i]} ${n}`).join(", ")}`}>
                <span>{z.dosis}</span>
                <div>
                  {z.anzahl.map(
                    (n, i) =>
                      n > 0 && (
                        <i key={v.feld.optionen[i]} className={`tb-s${i}`} style={{ flexGrow: n }}>
                          {n}
                        </i>
                      ),
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>
      <section className="tb-block">
        <h3>
          Verlauf <span className="mono">ein Kästchen je Tag</span>
        </h3>
        <Legende />
        <div className="tb-verlauf" aria-hidden="true">
          <div>
            <b />
            {BEWERTET.map((f) => (
              <span key={f.key}>{f.kurz}</span>
            ))}
          </div>
          {/* Bei vielen Tagen scrollt der Verlauf seitlich, zuerst sieht man die neuesten */}
          <div className="tb-raster" ref={(el) => el?.scrollTo(el.scrollWidth, 0)}>
            {verlauf(eintraege).map((a) => (
              <div key={a.tage[0].datum} style={{ flexGrow: a.tage.length, minWidth: a.tage.length * 6, maxWidth: a.tage.length * 16 }}>
                <b>{parseInt(a.dosis)}</b>
                {BEWERTET.map((f) => (
                  <div key={f.key}>
                    {a.tage.map((t) => (
                      <i key={t.datum} className={`tb-s${f.optionen.indexOf(t.werte[f.key])}`} />
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
        <p className="muted">Oben steht die Dosis in mg.</p>
      </section>
    </>
  );
}

/** Seite im Menü: nachtragen, Diagramme, Auswertung je Dosis, alle Tage, PDF. */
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
      <OffeneTage tage={offen} heute={tagebuch.heute} onPick={setDatum} />
      {tagebuch.eintraege.length === 0 && offen.length === 0 && <p className="muted">Los geht es am {formatDay(parseIso(tagebuch.start))}</p>}
      {tagebuch.eintraege.length > 0 && (
        <>
          <button type="button" className="tb-knopf" onClick={() => void versuche(() => shareFile(pdf(tagebuch)), "Das PDF ließ sich nicht teilen.")}>
            <i className="bi bi-file-earmark-pdf" /> Als PDF teilen
          </button>
          <Diagramme eintraege={tagebuch.eintraege} />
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
            <TageTabelle felder={FELDER} eintraege={tagebuch.eintraege} onPick={setDatum} />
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
