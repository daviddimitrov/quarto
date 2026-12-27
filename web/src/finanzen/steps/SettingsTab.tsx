import { useEffect, useRef, useState } from "react";
import Sortable from "sortablejs";

import { accountLabel, type Api, type IncomeLine, type PinStatus, type Settings } from "../api";
import { logout, userName } from "../../auth";
import { eur, monthLabel, monthToClose, parseAmount, shiftMonth } from "../format";
import { AmountInput, PageHead, SectionHead, useAsync } from "../ui";
import { EnterPin, NewPin, SignInAgain } from "../Pin";

const SPLIT_ACCOUNTS = ["hohe_kante", "urlaub", "quatschgeld", "etf"];

export function SettingsTab({ api }: { api: Api }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAsync();

  useEffect(() => {
    void run(async () => setSettings((await api.state()).settings));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!settings) {
    return (
      <>
        <PageHead title="Einstellungen" />
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      </>
    );
  }

  const update = (patch: Partial<Settings>) => {
    setSaved(false);
    setSettings({ ...settings, ...patch });
  };
  const thisMonth = shiftMonth(monthToClose(new Date()), 1);
  const incomeNow = settings.income
    .filter((l) => (!l.valid_from || l.valid_from <= thisMonth) && (!l.valid_to || thisMonth <= l.valid_to))
    .reduce((sum, l) => sum + l.amount, 0);
  const rules = [...settings.split_rules].sort((a, b) => a.valid_from.localeCompare(b.valid_from));
  const current = rules.at(-1);
  // Neue Regel gilt ab dem nächsten Abschluss.
  const nextRuleMonth = shiftMonth(monthToClose(new Date()), 1);

  return (
    <>
      <PageHead title="Einstellungen" />

      <SectionHead extra={<span className="mono muted">jetzt {eur(incomeNow, true)}</span>}>Einkünfte</SectionHead>
      <IncomeEditor lines={settings.income} onChange={(income) => update({ income })} />

      <SectionHead>Hohe Kante</SectionHead>
      <div className="grid3">
        <AmountInput label="Monatslöhne als Notgroschen" value={settings.hohe_kante_months} onChange={(v) => update({ hohe_kante_months: v ?? 3 })} />
      </div>
      <SonderpostenEditor items={settings.sonderposten} onChange={(sonderposten) => update({ sonderposten })} />

      <SectionHead>Sparziele</SectionHead>
      <GoalsEditor items={settings.goals} onChange={(goals) => update({ goals })} />

      <SectionHead>Aufteilung der Überschüsse</SectionHead>
      <table className="kv">
        <thead>
          <tr>
            <th>gültig ab</th>
            {SPLIT_ACCOUNTS.map((a) => (
              <th key={a}>{accountLabel(a)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.valid_from}>
              <td>{monthLabel(r.valid_from)}</td>
              {SPLIT_ACCOUNTS.map((a) => (
                <td key={a}>{Math.round((r.shares[a] ?? 0) * 100)} %</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {current && (
        <NewRule
          base={current.shares}
          from={nextRuleMonth}
          onAdd={(shares) => update({ split_rules: [...rules.filter((r) => r.valid_from !== nextRuleMonth), { valid_from: nextRuleMonth, shares }] })}
        />
      )}

      <div className="actions">
        {error && <span className="error small">{error}</span>}
        {saved && <span className="pos small">Gespeichert</span>}
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api.saveSettings(settings);
              setSaved(true);
            })
          }
        >
          Speichern
        </button>
      </div>

      <LockSetting api={api} />

      <SectionHead>Konto</SectionHead>
      <div className="actions start">
        <span className="mono muted">{userName()}</span>
        <button type="button" className="btn" onClick={() => logout()}>
          <i className="bi bi-box-arrow-right" /> Abmelden
        </button>
      </div>
    </>
  );
}

function NewRule({ base, from, onAdd }: { base: Record<string, number>; from: string; onAdd: (shares: Record<string, number>) => void }) {
  const [shares, setShares] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(SPLIT_ACCOUNTS.map((a) => [a, Math.round((base[a] ?? 0) * 100)])),
  );
  const sum = Object.values(shares).reduce<number>((s, v) => s + (v ?? 0), 0);
  return (
    <>
      <p className="muted small">Neue Aufteilung ab {monthLabel(from)}, in Prozent:</p>
      <div className="grid3">
        {SPLIT_ACCOUNTS.map((a) => (
          <AmountInput key={a} label={accountLabel(a)} value={shares[a]} onChange={(v) => setShares({ ...shares, [a]: v })} />
        ))}
      </div>
      <div className="actions start">
        <button
          type="button"
          className="btn"
          disabled={sum !== 100}
          onClick={() => onAdd(Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, (v ?? 0) / 100])))}
        >
          Übernehmen · {sum} %
        </button>
      </div>
    </>
  );
}

const KINDS: [string, string][] = [
  ["lohn", "Lohn"],
  ["kindergeld", "Kindergeld"],
  ["elterngeld", "Elterngeld"],
  ["sonstiges", "Sonstiges"],
];

/** Einkünfte mit Gültigkeit: gilt von Monat (leer = schon immer) bis Monat (leer = unbefristet). */
function IncomeEditor({ lines, onChange }: { lines: IncomeLine[]; onChange: (lines: IncomeLine[]) => void }) {
  const set = (i: number, patch: Partial<IncomeLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="list">
      {lines.map((l, i) => (
        <div className="edit-row" key={i}>
          <label className="mini">
            <span>Wer</span>
            <input className="inline-input" value={l.person} onChange={(e) => set(i, { person: e.target.value })} />
          </label>
          <label className="mini">
            <span>Art</span>
            <select className="inline-input" value={l.kind} onChange={(e) => set(i, { kind: e.target.value })}>
              {KINDS.map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </label>
          <label className="mini">
            <span>Betrag</span>
            <NumberInput label="Betrag" value={l.amount} onChange={(amount) => set(i, { amount })} />
          </label>
          <label className="mini">
            <span>gültig ab</span>
            <input className="inline-input" type="month" value={l.valid_from ?? ""} onChange={(e) => set(i, { valid_from: e.target.value || undefined })} />
          </label>
          <label className="mini">
            <span>gültig bis</span>
            <input className="inline-input" type="month" value={l.valid_to ?? ""} onChange={(e) => set(i, { valid_to: e.target.value || undefined })} />
          </label>
          <button type="button" className="icon-btn small" aria-label="entfernen" onClick={() => onChange(lines.filter((_, j) => j !== i))}>
            <i className="bi bi-trash" />
          </button>
        </div>
      ))}
      <p className="muted small">Leeres „ab“ heißt schon immer, leeres „bis“ unbefristet. Elterngeld z. B. mit ab und bis eintragen, den Lohn mit bis.</p>
      <div className="actions start">
        <button type="button" className="btn" onClick={() => onChange([...lines, { person: "", kind: "lohn", amount: 0, valid_from: shiftMonth(monthToClose(new Date()), 1) }])}>
          <i className="bi bi-plus-lg" /> Einkunft
        </button>
      </div>
    </div>
  );
}

const GOAL_ACCOUNTS = ["quatschgeld", "urlaub", "elternzeit"];

/** Sachen, auf die wir sparen: Name, Preis und auf welchem Konto. Je Konto zählt das oberste Ziel (domain.goals). */
function GoalsEditor({ items, onChange }: { items: Settings["goals"]; onChange: (items: Settings["goals"]) => void }) {
  const set = (i: number, patch: Partial<Settings["goals"][number]>) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  const list = useRef<HTMLDivElement>(null);
  const moveRef = useRef(move);
  moveRef.current = move;
  useEffect(() => {
    if (!list.current) return;
    const sortable = Sortable.create(list.current, {
      animation: 160,
      draggable: ".goal-row",
      handle: ".goal-grip",
      ghostClass: "ghost",
      onEnd: ({ item, from, oldIndex, oldDraggableIndex, newDraggableIndex }) => {
        // DOM zurücksetzen, React zeichnet die neue Reihenfolge selbst
        item.remove();
        from.insertBefore(item, from.children[oldIndex ?? 0] ?? null);
        if (oldDraggableIndex !== newDraggableIndex) moveRef.current(oldDraggableIndex ?? 0, newDraggableIndex ?? 0);
      },
    });
    return () => sortable.destroy();
  }, []);
  const isCurrent = (i: number) => items.findIndex((x) => x.account === items[i].account) === i;
  return (
    <div className="list" ref={list}>
      {items.length === 0 && <div className="empty">Noch kein Sparziel.</div>}
      {items.map((item, i) => (
        <div className={`edit-row goal-row${isCurrent(i) ? " current" : ""}`} key={i}>
          {isCurrent(i) && <span className="goal-pill">Aktuell</span>}
          <button
            type="button"
            className="goal-grip"
            aria-label={`${item.name || "Sparziel"} verschieben, Pfeiltasten hoch und runter`}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              move(i, i + (e.key === "ArrowUp" ? -1 : 1));
              const grips = list.current?.querySelectorAll<HTMLElement>(".goal-grip");
              grips?.[i + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
            }}
          >
            <i className="bi bi-grip-vertical" />
          </button>
          <label className="mini">
            <span>Wofür</span>
            <input className="inline-input" placeholder="Wofür" value={item.name} onChange={(e) => set(i, { name: e.target.value })} />
          </label>
          <label className="mini">
            <span>Konto</span>
            <select className="inline-input" value={item.account} onChange={(e) => set(i, { account: e.target.value })}>
              {[...new Set([...GOAL_ACCOUNTS, item.account])].map((a) => (
                <option key={a} value={a}>
                  {accountLabel(a)}
                </option>
              ))}
            </select>
          </label>
          <label className="mini">
            <span>Preis</span>
            <NumberInput label="Preis" value={item.amount} onChange={(amount) => set(i, { amount })} />
          </label>
          <button
            type="button"
            className="icon-btn small"
            aria-label="entfernen"
            onClick={() => window.confirm(`„${item.name}“ entfernen?`) && onChange(items.filter((_, j) => j !== i))}
          >
            <i className="bi bi-trash" />
          </button>
        </div>
      ))}
      <div className="actions start">
        <button type="button" className="btn" onClick={() => onChange([...items, { account: "quatschgeld", name: "", amount: 0 }])}>
          <i className="bi bi-plus-lg" /> Sparziel
        </button>
      </div>
    </div>
  );
}

function SonderpostenEditor({ items, onChange }: { items: Settings["sonderposten"]; onChange: (items: Settings["sonderposten"]) => void }) {
  return (
    <div className="list">
      {items.map((item, i) => (
        <div className="edit-row two" key={i}>
          <label className="mini">
            <span>Sonderposten</span>
            <input
              className="inline-input"
              value={item.name}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
          </label>
          <label className="mini">
            <span>Betrag</span>
            <NumberInput label="Betrag" value={item.amount} onChange={(amount) => onChange(items.map((x, j) => (j === i ? { ...x, amount } : x)))} />
          </label>
          <button
            type="button"
            className="icon-btn small"
            aria-label="entfernen"
            onClick={() => window.confirm(`„${item.name}“ entfernen?`) && onChange(items.filter((_, j) => j !== i))}
          >
            <i className="bi bi-trash" />
          </button>
        </div>
      ))}
      <div className="actions start">
        <button type="button" className="btn" onClick={() => onChange([...items, { name: "Neuer Sonderposten", amount: 0 }])}>
          <i className="bi bi-plus-lg" /> Sonderposten
        </button>
      </div>
    </div>
  );
}

function NumberInput({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  // Nach Löschen einer Zeile rückt eine andere an diese Stelle: Text dann vom neuen Wert übernehmen.
  useEffect(() => {
    if (parseAmount(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      className="inline-input num"
      aria-label={label}
      inputMode="decimal"
      value={text}
      aria-invalid={parseAmount(text) === null}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseAmount(e.target.value);
        if (v !== null) onChange(v);
      }}
    />
  );
}

/** PIN ändern, ausschalten oder festlegen. Gilt für das Konto, also auf allen Geräten. */
function LockSetting({ api }: { api: Api }) {
  const [status, setStatus] = useState<PinStatus | null>(null);
  const [task, setTask] = useState<"aendern" | "aus" | null>(null);
  const [old, setOld] = useState<string>();
  const { error, run } = useAsync();
  useEffect(() => {
    void run(async () => setStatus((await api.pin()).status));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  const finish = (next: PinStatus) => {
    setStatus(next);
    setTask(null);
    setOld(undefined);
  };
  const verified = (pin: string) =>
    task === "aus" ? void run(async () => finish((await api.savePin(null, pin)).status)) : setOld(pin);

  return (
    <>
      <SectionHead>Sperre</SectionHead>
      <p className="muted small">Fragt nach der PIN, wenn Finanzen länger als fünf Minuten nicht offen war. Gilt auf allen Geräten.</p>
      {status === "anmelden" ? (
        <div className="lock-screen">
          <SignInAgain text="Die alte PIN gilt nicht mehr. Melde dich neu an, danach legst du eine neue fest." />
        </div>
      ) : task ? (
        <div className="lock-screen">
          {status === "an" && old === undefined ? (
            <EnterPin api={api} title={task === "aus" ? "PIN eingeben" : "Alte PIN eingeben"} onOk={verified} onStatus={finish} />
          ) : (
            <NewPin api={api} old={old} onDone={(r) => finish(r.status)} />
          )}
          <button type="button" className="pin-link" onClick={() => finish(status ?? "an")}>
            Abbrechen
          </button>
        </div>
      ) : (
        status && (
          <div className="actions start">
            {status === "an" && (
              <span className="pos small">
                <i className="bi bi-lock" /> Sperre ist an
              </span>
            )}
            <button type="button" className="btn" onClick={() => setTask("aendern")}>
              {status === "an" ? "PIN ändern" : "PIN festlegen"}
            </button>
            {status === "an" && (
              <button type="button" className="btn" onClick={() => setTask("aus")}>
                Ausschalten
              </button>
            )}
          </div>
        )
      )}
      {error && <p className="error small">{error}</p>}
    </>
  );
}
