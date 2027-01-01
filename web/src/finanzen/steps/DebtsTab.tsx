import { useCallback, useEffect, useState } from "react";

import type { Api, Debt } from "../api";
import { eur, signed, slug } from "../format";
import { feiern } from "../../erfolg";
import { Dialog, Formular } from "../../todo/dialogs";
import { AmountInput, PageHead, SectionHead, useAsync } from "../ui";
import "../../todo/todo.css";
import "../abschluss.css";

const DIRECTIONS = [
  ["owed_to_us", "schuldet uns"],
  ["we_owe", "wir schulden"],
] as const;

/** Eigene Seite für Außenstände: eintragen und ganz oder teilweise abzahlen. */
export function DebtsTab({ api }: { api: Api }) {
  const [debts, setDebts] = useState<Debt[] | null>(null);
  const [neu, setNeu] = useState(false);
  const { error: loadError, run: load } = useAsync();

  const reload = useCallback(async () => {
    setDebts((await api.state()).debts ?? []);
  }, [api]);

  useEffect(() => {
    void load(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  const plus = (
    <button type="button" className="icon-btn small" aria-label="Neuer Eintrag" onClick={() => setNeu(true)}>
      <i className="bi bi-plus-lg" />
    </button>
  );

  return (
    <>
      <PageHead title="Außenstände" nav={plus} />
      {debts ? <Debts api={api} debts={debts} onChange={reload} /> : <p className={loadError ? "error" : "loading"}>{loadError ?? "Lade …"}</p>}
      {neu && <NeuerEintrag api={api} onSaved={reload} onClose={() => setNeu(false)} />}
    </>
  );
}

/** Pop-up hinter dem Plus. */
function NeuerEintrag({ api, onSaved, onClose }: { api: Api; onSaved: () => Promise<void>; onClose: () => void }) {
  const [person, setPerson] = useState("");
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [direction, setDirection] = useState<Debt["direction"]>("owed_to_us");
  const save = async () => {
    const id = `${slug(person)}-${Date.now().toString(36)}`.slice(0, 64);
    await api.saveDebt({ id, person: person.trim(), reason: reason.trim() || undefined, amount: amount ?? 0, direction, date: new Date().toISOString().slice(0, 10) });
    await onSaved();
    onClose();
  };
  return (
    <Formular title="Neuer Eintrag" gesperrt={!person.trim() || !amount} onSave={save} onClose={onClose}>
      <div className="seg seg-small">
        {DIRECTIONS.map(([key, label]) => (
          <button key={key} type="button" className={direction === key ? "active" : ""} onClick={() => setDirection(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="ab-felder">
        <label className="field">
          <span>Wer</span>
          <input value={person} onChange={(e) => setPerson(e.target.value)} />
        </label>
        <label className="field">
          <span>Grund</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <AmountInput label="Betrag" value={amount} onChange={setAmount} />
      </div>
    </Formular>
  );
}

/** Nach einer Teilzahlung bleibt der Rest offen, ab dem vollen Betrag ist der Eintrag beglichen. */
export function abgezahlt(d: Debt, betrag: number): Debt {
  const rest = Math.round((d.amount - betrag) * 100) / 100;
  if (rest <= 0) return { ...d, settled: true };
  return { ...d, amount: rest, paid: Math.round(((d.paid ?? 0) + betrag) * 100) / 100 };
}

/** Pop-up eines Eintrags: ganz oder teilweise abgezahlt. Löschen steht bewusst klein darunter. */
function Abzahlen({ api, debt, onSaved, onClose }: { api: Api; debt: Debt; onSaved: () => Promise<void>; onClose: () => void }) {
  const [teil, setTeil] = useState(false);
  const [betrag, setBetrag] = useState<number | null>(null);
  const { busy, error, run } = useAsync();
  const fertig = (arbeit: Promise<unknown>) =>
    run(async () => {
      await arbeit;
      await onSaved();
      onClose();
    });
  const begleichen = (d: Debt) => fertig(api.saveDebt(d).then(() => void (d.settled && feiern("kette", "Beglichen", `${d.person} · ${eur(debt.amount)}`))));
  const rest = betrag && betrag > 0 ? abgezahlt(debt, betrag) : null;
  return (
    <Dialog title={debt.reason ? `${debt.person} · ${debt.reason}` : debt.person} onClose={onClose}>
      <p className="ab-offen">
        <b>{eur(debt.amount)}</b> {debt.settled ? "beglichen" : "offen"}
        {debt.paid ? <span className="muted">, schon {eur(debt.paid)} abgezahlt</span> : null}
      </p>
      {error && <p className="error small">{error}</p>}
      {!debt.settled && !teil && (
        <div className="ab-zahlen">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void begleichen(abgezahlt(debt, debt.amount))}>
            Ganz abgezahlt
          </button>
          <button type="button" className="btn wide" disabled={busy} onClick={() => setTeil(true)}>
            Teilweise abgezahlt
          </button>
        </div>
      )}
      {!debt.settled && teil && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (rest) void begleichen(rest);
          }}
        >
          <div className="ab-felder">
            <AmountInput label="Abgezahlt" hint={rest ? (rest.settled ? "damit ist alles beglichen" : `${eur(rest.amount)} bleiben offen`) : "Betrag eingeben"} value={betrag} onChange={setBetrag} />
          </div>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setTeil(false)}>
              Zurück
            </button>
            <button type="submit" className="btn primary" disabled={busy || !rest}>
              Speichern
            </button>
          </div>
        </form>
      )}
      {!teil && (
        <button type="button" className="link-btn ab-weg" disabled={busy} onClick={() => window.confirm(`Eintrag „${debt.person}“ löschen?`) && void fertig(api.deleteDebt(debt.id))}>
          Eintrag löschen
        </button>
      )}
    </Dialog>
  );
}

function Debts({ api, debts, onChange }: { api: Api; debts: Debt[]; onChange: () => Promise<void> }) {
  const [showSettled, setShowSettled] = useState(false);
  const [wahl, setWahl] = useState<Debt | null>(null);
  const { busy, error, run } = useAsync();

  const open = debts.filter((d) => !d.settled);
  const settled = debts.filter((d) => d.settled);
  const net = open.reduce((sum, d) => sum + (d.direction === "we_owe" ? -d.amount : d.amount), 0);

  const wiederOffen = (d: Debt) =>
    run(async () => {
      await api.saveDebt({ ...d, settled: false });
      await onChange();
    });

  const row = (d: Debt) => {
    const tippe = () => (d.settled ? void wiederOffen(d) : setWahl(d));
    return (
      <div key={d.id} className={`row ${d.settled ? "checked" : ""}`}>
        <button type="button" className="check" aria-label={d.settled ? "wieder offen" : "abgezahlt"} disabled={busy} onClick={tippe}>
          <i className="bi bi-check-lg" />
        </button>
        <div className="row-main">
          <button type="button" className="row-line" onClick={() => setWahl(d)}>
            <span className="name">
              {d.person}
              {d.reason && <span className="muted"> · {d.reason}</span>}
            </span>
            <span className={`chip ${d.direction === "we_owe" ? "hot" : "ok"}`}>
              {d.direction === "we_owe" ? "−" : "+"}
              {eur(d.amount, true)}
            </span>
            <i className="bi bi-chevron-right chevron" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {error && <p className="error small">{error}</p>}
      <SectionHead extra={<span className="mono muted">{open.length} offen · netto {signed(net)}</span>}>Außenstände</SectionHead>
      <div className="list">
        {open.length === 0 && <div className="empty">Nichts offen.</div>}
        {open.map(row)}
      </div>
      {settled.length > 0 && (
        <>
          <button type="button" className="link-btn" onClick={() => setShowSettled(!showSettled)}>
            {showSettled ? "Beglichene ausblenden" : `${settled.length} beglichene anzeigen`}
          </button>
          {showSettled && <div className="list">{settled.map(row)}</div>}
        </>
      )}
      {wahl && <Abzahlen api={api} debt={wahl} onSaved={onChange} onClose={() => setWahl(null)} />}
    </>
  );
}
