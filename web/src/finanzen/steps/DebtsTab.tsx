import { useCallback, useEffect, useState } from "react";

import type { Api, Debt } from "../api";
import { eur, parseAmount, signed, slug } from "../format";
import { PageHead, SectionHead, useAsync } from "../ui";

const DIRECTIONS = [
  ["owed_to_us", "schuldet uns"],
  ["we_owe", "wir schulden"],
] as const;

/** Eigene Seite für Außenstände: eintragen, abhaken, löschen. */
export function DebtsTab({ api }: { api: Api }) {
  const [debts, setDebts] = useState<Debt[] | null>(null);
  const { error: loadError, run: load } = useAsync();

  const reload = useCallback(async () => {
    setDebts((await api.state()).debts ?? []);
  }, [api]);

  useEffect(() => {
    void load(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  const open = (debts ?? []).filter((d) => !d.settled);
  const net = open.reduce((sum, d) => sum + (d.direction === "we_owe" ? -d.amount : d.amount), 0);

  return (
    <>
      <PageHead title="Außenstände" meta={debts ? `netto ${signed(net)}` : undefined} />
      {debts ? <Debts api={api} debts={debts} onChange={reload} /> : <p className={loadError ? "error" : "loading"}>{loadError ?? "Lade …"}</p>}
    </>
  );
}

function Debts({ api, debts, onChange }: { api: Api; debts: Debt[]; onChange: () => Promise<void> }) {
  const [person, setPerson] = useState("");
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<Debt["direction"]>("owed_to_us");
  const [showSettled, setShowSettled] = useState(false);
  const { busy, error, run } = useAsync();

  const open = debts.filter((d) => !d.settled);
  const settled = debts.filter((d) => d.settled);
  const value = parseAmount(amount);

  const add = () =>
    run(async () => {
      if (!person.trim() || !value) return;
      const id = `${slug(person)}-${Date.now().toString(36)}`.slice(0, 64);
      await api.saveDebt({ id, person: person.trim(), reason: reason.trim() || undefined, amount: value, direction, date: new Date().toISOString().slice(0, 10) });
      setPerson("");
      setReason("");
      setAmount("");
      await onChange();
    });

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
      <SectionHead extra={<span className="mono muted">{open.length} offen</span>}>Außenstände</SectionHead>
      {error && <p className="error small">{error}</p>}
      <div className="list">
        {open.length === 0 && <div className="empty">Nichts offen.</div>}
        {open.map(row)}
      </div>
      <div className="debt-form">
        <div className="seg seg-small">
          {DIRECTIONS.map(([key, label]) => (
            <button key={key} type="button" className={direction === key ? "active" : ""} onClick={() => setDirection(key)}>
              {label}
            </button>
          ))}
        </div>
        <div className="debt-inputs">
          <input className="inline-input" aria-label="Wer" placeholder="Wer" value={person} onChange={(e) => setPerson(e.target.value)} />
          <input className="inline-input" aria-label="Grund" placeholder="Grund" value={reason} onChange={(e) => setReason(e.target.value)} />
          <input className="inline-input" aria-label="Betrag" placeholder="Betrag" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button type="button" className="btn primary" disabled={busy || !person.trim() || !value} onClick={() => void add()}>
            <i className="bi bi-plus-lg" /> Eintragen
          </button>
        </div>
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
