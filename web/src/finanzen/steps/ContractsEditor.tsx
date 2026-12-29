import { useState } from "react";

import { CATEGORIES, type Api, type Contract } from "../api";
import { eur, parseAmount, slug } from "../format";
import { Formular } from "../../todo/dialogs";
import { AmountInput, SectionHead } from "../ui";
import "../../todo/todo.css";
import "../abschluss.css";

const TURNUS: [number, string][] = [
  [1, "monatlich"],
  [3, "alle 3 Monate"],
  [6, "halbjährlich"],
  [12, "jährlich"],
];

function monthly(c: Contract, incomeTotal: number): number {
  const base = c.percent_of_income !== undefined ? incomeTotal * c.percent_of_income : (c.amount ?? 0);
  return base / c.turnus;
}

export function ContractsEditor(props: {
  api: Api;
  contracts: Contract[];
  incomeTotal: number;
  endingSoon: string[];
  onChange: () => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState<Contract | null>(null);

  // Personen kommen aus den Daten, nicht aus dem Code.
  const who = [...new Set(["Alle", ...props.contracts.map((c) => c.who)])];

  const fertig = async () => {
    await props.onChange();
    setOpen(null);
  };

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    setDraft("");
    const id = slug(name);
    setOpen(props.contracts.find((c) => c.id === id) ?? { id, name, who: "Alle", turnus: 1, amount: 0, kind: "fix" });
  };

  const isActive = (c: Contract) => c.active !== false;
  const groups: [string, Contract[]][] = [
    ["Verträge", props.contracts.filter((c) => c.kind === "fix" || !c.kind)],
    // Laufende Abos zuerst, gekündigte darunter: so sieht man alles, was man wieder buchen könnte.
    ["Abos", props.contracts.filter((c) => c.kind === "abo").sort((a, b) => Number(isActive(b)) - Number(isActive(a)))],
    ["Sparraten", props.contracts.filter((c) => c.kind === "saving")],
  ];

  return (
    <div>
      <div className="quick">
        <i className="bi bi-plus-lg" />
        <input
          aria-label="Neuer Vertrag"
          placeholder="Neuer Vertrag"
          value={draft}
          enterKeyHint="done"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // Sonst löst derselbe Tastendruck im Pop-up schon „Speichern“ aus
            e.preventDefault();
            add();
          }}
        />
      </div>
      {groups.map(([title, list]) => (
        <div key={title}>
          <SectionHead extra={<span className="mono muted">{eur(list.filter(isActive).reduce((s, c) => s + monthly(c, props.incomeTotal), 0), true)}</span>}>
            {title}
          </SectionHead>
          {list.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`contract-row ${props.endingSoon.includes(c.id) ? "ending" : ""} ${isActive(c) ? "" : "inactive"}`}
                style={{ width: "100%", textAlign: "left" }}
                onClick={() => setOpen(c)}
              >
                <span className="name">{c.name}</span>
                <span className="mono muted small">{c.who}</span>
                {isActive(c) ? (
                  <span className="mono monthly">{eur(monthly(c, props.incomeTotal))}</span>
                ) : (
                  <span className="chip">gekündigt</span>
                )}
                <i className="bi bi-chevron-right chevron" />
              </button>
          ))}
        </div>
      ))}
      {open && (
        <ContractForm
          contract={open}
          who={who}
          onSave={async (c) => {
            await props.api.saveContract(c);
            await fertig();
          }}
          onRemove={
            props.contracts.some((c) => c.id === open.id)
              ? async () => {
                  await props.api.deleteContract(open.id);
                  await fertig();
                }
              : undefined
          }
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** Pop-up zum Anlegen und Ändern, gespeichert wird erst mit „Speichern“. */
function ContractForm(props: {
  contract: Contract;
  who: string[];
  onSave: (c: Contract) => Promise<void>;
  onRemove?: () => Promise<void>;
  onClose: () => void;
}) {
  const [c, setC] = useState(props.contract);
  const [amount, setAmount] = useState<number | null>(c.amount ?? 0);
  const [percent, setPercent] = useState(String(Math.round((c.percent_of_income ?? 0) * 1000) / 10).replace(".", ","));
  const anteil = c.percent_of_income !== undefined;
  const wert = anteil ? parseAmount(percent) : amount;
  return (
    <Formular
      title={c.name}
      frage={`„${c.name}“ löschen?`}
      gesperrt={wert === null}
      onSave={() => props.onSave({ ...c, ...(anteil ? { percent_of_income: (wert ?? 0) / 100 } : { amount: wert ?? 0 }) })}
      onDelete={props.onRemove}
      onClose={props.onClose}
    >
      <div className="ab-felder">
        {anteil ? (
          <label className="field">
            <span>Anteil Einkommen (%)</span>
            <input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />
          </label>
        ) : (
          <AmountInput label="Betrag" hint="pro Zahlung" value={amount} onChange={setAmount} />
        )}
        <label className="field">
          <span>Turnus</span>
          <select value={c.turnus} onChange={(e) => setC({ ...c, turnus: Number(e.target.value) })}>
            {TURNUS.map(([t, label]) => (
              <option key={t} value={t}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Wer</span>
          <select value={c.who} onChange={(e) => setC({ ...c, who: e.target.value })}>
            {props.who.map((w) => (
              <option key={w}>{w}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Typ</span>
          <select value={c.kind} onChange={(e) => setC({ ...c, kind: e.target.value as Contract["kind"] })}>
            <option value="fix">Vertrag</option>
            <option value="abo">Abo</option>
            <option value="saving">Sparrate</option>
          </select>
        </label>
        {c.kind === "fix" && (
          <label className="field">
            <span>Kategorie</span>
            <select value={c.category ?? ""} onChange={(e) => setC({ ...c, category: e.target.value || undefined })}>
              <option value="">Automatisch</option>
              {CATEGORIES.filter((x) => x !== "Abos" && x !== "Sparraten").map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Vertragsende</span>
          <input type="date" value={c.ends ?? ""} onChange={(e) => setC({ ...c, ends: e.target.value || undefined })} />
        </label>
        {c.kind === "abo" && (
          <label className="field">
            <span>Status</span>
            <select value={c.active === false ? "aus" : "an"} onChange={(e) => setC({ ...c, active: e.target.value === "an" })}>
              <option value="an">läuft</option>
              <option value="aus">gekündigt</option>
            </select>
          </label>
        )}
      </div>
    </Formular>
  );
}
