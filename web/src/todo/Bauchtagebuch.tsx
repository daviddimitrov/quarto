import { useState } from "react";

import { errorText, type TodoApi } from "./api";
import { auswertung, FELDER, phaseAm, phaseName, phaseTage, phaseText, quote, quoteText, sichtbar, tagNr, type Bauchtagebuch, type Ergebnis, type Quote, type Wechsel } from "./bauchtagebuch";
import { pdf } from "./bauchtagebuchPdf";
import type { TodoStore } from "./store";
import { fehlend } from "./tagebuch";
import { FragenSheet, OffeneTage, TageTabelle } from "./Tagebuch";
import { shareFile } from "../finanzen/snapshot";
import "./bauchtagebuch.css";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";

/** To-do in Heute vor einer neuen Phase, zum Abhaken. */
export function WechselKarte({ wechsel, api, store }: { wechsel: Wechsel; api: TodoApi; store: TodoStore }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abhaken = async () => {
    setBusy(true);
    setError(null);
    try {
      store.setBauch(await api.changeBauch({ wechsel: wechsel.von }));
    } catch (e) {
      setError(errorText(e, NO_NET));
      setBusy(false);
    }
  };
  return (
    <div className="tb-karte">
      <button type="button" className="check" aria-label={`${wechsel.name} erledigt`} disabled={busy} onClick={() => void abhaken()}>
        {busy && <i className="bi bi-check-lg" />}
      </button>
      <span>
        <strong>{wechsel.name}</strong>
        {wechsel.hinweis && <small>{wechsel.hinweis}</small>}
        {error && <small role="alert">{error}</small>}
      </span>
    </div>
  );
}

export function BauchSheet({ bauch, datum, api, store, onClose }: { bauch: Bauchtagebuch; datum: string; api: TodoApi; store: TodoStore; onClose: () => void }) {
  const phase = phaseAm(bauch.phasen, datum);
  return <FragenSheet label="Bauchtagebuch" stand={bauch} datum={datum} felderFuer={(w) => sichtbar(w, phase)} onSave={async (w) => store.setBauch(await api.saveBauch(datum, w))} onClose={onClose} />;
}

function Balken({ label, q }: { label: string; q: Quote }) {
  return (
    <div className="bt-balken">
      <span>{label}</span>
      <i>
        <b style={{ width: `${q.von ? (100 * q.gut) / q.von : 0}%` }} />
      </i>
      <strong>{quoteText(q)}</strong>
    </div>
  );
}

const STUFE: Partial<Record<Ergebnis, string>> = { Verdacht: " stark", Unklar: " mittel" };

function PlanFeld({ bauch, api, store }: { bauch: Bauchtagebuch; api: TodoApi; store: TodoStore }) {
  const [text, setText] = useState(bauch.plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const speichern = async () => {
    setBusy(true);
    setError(null);
    try {
      store.setBauch(await api.changeBauch({ plan: text }));
    } catch (e) {
      setError(errorText(e, NO_NET));
    }
    setBusy(false);
  };
  return (
    <>
      <textarea className="bt-plan" aria-label="Plan" wrap="off" rows={10} spellCheck={false} autoCapitalize="off" value={text} onChange={(e) => setText(e.target.value)} />
      <p className="muted">Eine Zeile pro Phase: von | bis | art | lebensmittel | hinweis. Art ist normal, ohne, gegenprobe oder info.</p>
      {error && (
        <p className="gm-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="tb-knopf" disabled={busy || text === bauch.plan} onClick={() => void speichern()}>
        {text === bauch.plan && text ? "Gespeichert" : "Plan speichern"}
      </button>
    </>
  );
}

/** Seite im Menü: aktuelle Phase, nachtragen, Auswertung je Lebensmittel, PDF, alle Tage, Plan. */
export function BauchSeite({ bauch, api, store }: { bauch: Bauchtagebuch; api: TodoApi; store: TodoStore }) {
  const [datum, setDatum] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const phase = phaseAm(bauch.phasen, bauch.heute);
  const infos = bauch.phasen.filter((p) => p.art === "info" && p.von <= bauch.heute);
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
      {phase && (
        <section className="tb-block">
          <h3>{phaseText(phase, bauch.heute)}</h3>
          {phase.art !== "info" && phase.hinweis && <p className="bt-hinweis">{phase.hinweis}</p>}
          <div className="bt-fort" aria-hidden="true">
            <b style={{ width: `${(100 * tagNr(phase, bauch.heute)) / phaseTage(phase)}%` }} />
          </div>
        </section>
      )}
      <OffeneTage tage={fehlend(bauch)} heute={bauch.heute} onPick={setDatum} />
      {auswertung(bauch).map((z) => (
        <section key={z.lebensmittel} className="tb-block">
          <h3>
            {z.lebensmittel} <b className={`bt-pille${STUFE[z.ergebnis] ?? ""}`}>{z.ergebnis}</b>
          </h3>
          <Balken label="Normal" q={z.normal} />
          <Balken label="Ohne" q={z.ohne} />
          <Balken label="Gegenprobe" q={z.gegenprobe} />
        </section>
      ))}
      {infos.length > 0 && (
        <section className="bt-infos">
          {infos.map((p) => (
            <div key={p.von}>
              <span>{phaseName(p)}</span>
              <strong>{quoteText(quote(bauch.eintraege, [p]))}</strong>
            </div>
          ))}
        </section>
      )}
      {bauch.phasen.length > 0 && <p className="muted bt-satz">Zahlen sind gute Tage. Hinweise, keine Diagnose.</p>}
      {bauch.eintraege.length > 0 && (
        <>
          <button type="button" className="tb-knopf" onClick={() => void versuche(() => shareFile(pdf(bauch)), "Das PDF ließ sich nicht teilen.")}>
            <i className="bi bi-file-earmark-pdf" /> Als PDF teilen
          </button>
          <details className="tb-block">
            <summary>
              Alle Tage <span className="mono">{bauch.eintraege.length}</span>
              <i className="bi bi-chevron-right" />
            </summary>
            <TageTabelle felder={FELDER} eintraege={bauch.eintraege} onPick={setDatum} />
          </details>
        </>
      )}
      <details className="tb-block">
        <summary>
          Plan <span className="mono">{bauch.phasen.length === 1 ? "1 Phase" : `${bauch.phasen.length} Phasen`}</span>
          <i className="bi bi-chevron-right" />
        </summary>
        <PlanFeld bauch={bauch} api={api} store={store} />
      </details>
      {error && (
        <p className="gm-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="tb-aus" onClick={() => void versuche(async () => store.setBauch(await api.changeBauch({ aus: !bauch.aus })), NO_NET)}>
        {bauch.aus ? "Tägliches To-do einschalten" : "Tägliches To-do ausschalten"}
      </button>
      {datum && <BauchSheet key={datum} bauch={bauch} datum={datum} api={api} store={store} onClose={() => setDatum(null)} />}
    </div>
  );
}
