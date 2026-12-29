import { useCallback, useEffect, useState } from "react";

import type { Api, Debt } from "../api";
import { eur, signed, slug } from "../format";
import { Formular } from "../../todo/dialogs";
import { AmountInput, PageHead, SectionHead, useAsync } from "../ui";
import "../../todo/todo.css";
import "../abschluss.css";

const DIRECTIONS = [
  ["owed_to_us", "schuldet uns"],
  ["we_owe", "wir schulden"],
] as const;

/** Eigene Seite für Außenstände: eintragen, abhaken, löschen. */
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

function Debts({ api, debts, onChange }: { api: Api; debts: Debt[]; onChange: () => Promise<void> }) {
  const [showSettled, setShowSettled] = useState(false);
  const { busy, error, run } = useAsync();

  const open = debts.filter((d) => !d.settled);
  const settled = debts.filter((d) => d.settled);
  const net = open.reduce((sum, d) => sum + (d.direction === "we_owe" ? -d.amount : d.amount), 0);

  const toggle = (d: Debt) =>
    run(async () => {
      await api.saveDebt({ ...d, settled: !d.settled });
      await onChange();
    });

  const remove = (d: Debt) =>
    run(async () => {
      if (!window.confirm(`Eintrag „${d.person}“ löschen?`)) return;
      await api.deleteDebt(d.id);
      await onChange();
    });

  const row = (d: Debt) => (
    <div key={d.id} className={`row ${d.settled ? "checked" : ""}`}>
      <button type="button" className="check" aria-label={d.settled ? "wieder offen" : "beglichen"} disabled={busy} onClick={() => void toggle(d)}>
        <i className="bi bi-check-lg" />
      </button>
      <div className="row-main">
        <div className="row-line">
          <span className="name">
            {d.person}
            {d.reason && <span className="muted"> · {d.reason}</span>}
          </span>
          <span className={`chip ${d.direction === "we_owe" ? "hot" : "ok"}`}>
            {d.direction === "we_owe" ? "−" : "+"}
            {eur(d.amount, true)}
          </span>
          <button type="button" className="more" aria-label="löschen" disabled={busy} onClick={() => void remove(d)}>
            <i className="bi bi-x" />
          </button>
        </div>
      </div>
    </div>
  );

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
    </>
  );
}
