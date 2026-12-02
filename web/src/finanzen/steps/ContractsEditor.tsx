import { useState } from "react";

import { CATEGORIES, type Api, type Contract } from "../api";
import { eur, parseAmount, slug } from "../format";
import { SectionHead, useAsync } from "../ui";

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
  const { busy, error, run } = useAsync();
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  // Personen kommen aus den Daten, nicht aus dem Code.
  const who = [...new Set(["Alle", ...props.contracts.map((c) => c.who)])];

  const save = (c: Contract) =>
    run(async () => {
      await props.api.saveContract(c);
      await props.onChange();
    });

  const remove = (c: Contract) =>
    run(async () => {
      if (!window.confirm(`„${c.name}“ entfernen?`)) return;
      await props.api.deleteContract(c.id);
      setOpen(null);
      await props.onChange();
    });

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    setDraft("");
    setOpen(slug(name));
    void save({ id: slug(name), name, who: "Alle", turnus: 1, amount: 0, kind: "fix" });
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
      {error && <p className="error small">{error}</p>}
      {groups.map(([title, list]) => (
        <div key={title}>
          <SectionHead extra={<span className="mono muted">{eur(list.filter(isActive).reduce((s, c) => s + monthly(c, props.incomeTotal), 0), true)}</span>}>
            {title}
          </SectionHead>
          {list.map((c) => (
            <div key={c.id}>
              <button
                type="button"
                className={`contract-row ${props.endingSoon.includes(c.id) ? "ending" : ""} ${isActive(c) ? "" : "inactive"}`}
                style={{ width: "100%", textAlign: "left" }}
                onClick={() => setOpen(open === c.id ? null : c.id)}
              >
                <span className="name">{c.name}</span>
                <span className="mono muted small">{c.who}</span>
                {isActive(c) ? (
                  <span className="mono monthly">{eur(monthly(c, props.incomeTotal))}</span>
                ) : (
                  <span className="chip">gekündigt</span>
                )}
                <i className={`bi bi-chevron-${open === c.id ? "up" : "down"} chevron`} />
              </button>
              {open === c.id && <ContractForm contract={c} who={who} busy={busy} onSave={save} onRemove={remove} />}
            </div>
          ))}
        </div>
      ))}
      <div className="quick">
        <i className="bi bi-plus-lg" />
        <input
          aria-label="Neuer Vertrag"
          placeholder="Neuer Vertrag"
          value={draft}
          enterKeyHint="done"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
      </div>
    </div>
  );
}

function ContractForm(props: {
  contract: Contract;
  who: string[];
  busy: boolean;
  onSave: (c: Contract) => void;
  onRemove: (c: Contract) => void;
}) {
  const c = props.contract;
  return (
    <div className="contract-edit">
      <label className="field">
        <span>Typ</span>
        <select value={c.kind} disabled={props.busy} onChange={(e) => props.onSave({ ...c, kind: e.target.value as Contract["kind"] })}>
          <option value="fix">Vertrag</option>
          <option value="abo">Abo</option>
          <option value="saving">Sparrate</option>
        </select>
      </label>
      {c.kind === "fix" && (
        <label className="field">
          <span>Kategorie</span>
          <select
            value={c.category ?? ""}
            disabled={props.busy}
            onChange={(e) => props.onSave({ ...c, category: e.target.value || undefined })}
          >
            <option value="">Automatisch</option>
            {CATEGORIES.filter((x) => x !== "Abos" && x !== "Sparraten").map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Wer</span>
        <select value={c.who} disabled={props.busy} onChange={(e) => props.onSave({ ...c, who: e.target.value })}>
          {props.who.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Turnus</span>
        <select value={c.turnus} disabled={props.busy} onChange={(e) => props.onSave({ ...c, turnus: Number(e.target.value) })}>
          {TURNUS.map(([t, label]) => (
            <option key={t} value={t}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {c.percent_of_income !== undefined ? (
        <label className="field">
          <span>Anteil Einkommen (%)</span>
          <input
            inputMode="decimal"
            defaultValue={Math.round(c.percent_of_income * 1000) / 10}
            disabled={props.busy}
            onBlur={(e) => {
              const v = parseAmount(e.target.value);
              if (v !== null && v / 100 !== c.percent_of_income) props.onSave({ ...c, percent_of_income: v / 100 });
            }}
          />
        </label>
      ) : (
        <label className="field">
          <span>Betrag pro Zahlung</span>
          <input
            inputMode="decimal"
            defaultValue={c.amount ?? 0}
            disabled={props.busy}
            onBlur={(e) => {
              const v = parseAmount(e.target.value);
              if (v !== null && v !== c.amount) props.onSave({ ...c, amount: v });
            }}
          />
        </label>
      )}
      <label className="field">
        <span>Vertragsende</span>
        <input
          type="date"
          defaultValue={c.ends ?? ""}
          disabled={props.busy}
          onBlur={(e) => {
            const ends = e.target.value || undefined;
            if (ends !== c.ends) props.onSave({ ...c, ends });
          }}
        />
      </label>
      <div className="actions start" style={{ gridColumn: "1 / -1" }}>
        {c.kind === "abo" && (
          <button type="button" className="btn" disabled={props.busy} onClick={() => props.onSave({ ...c, active: c.active === false })}>
            {c.active === false ? (
              <>
                <i className="bi bi-play" /> Wieder aktiv
              </>
            ) : (
              <>
                <i className="bi bi-pause" /> Gekündigt
              </>
            )}
          </button>
        )}
        <button type="button" className="btn danger" disabled={props.busy} onClick={() => props.onRemove(c)}>
          <i className="bi bi-trash" /> Entfernen
        </button>
      </div>
    </div>
  );
}
