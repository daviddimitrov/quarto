import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { accountLabel, type Api, type CloseView, type State } from "../api";
import { eur, monthLabel, shiftMonth, signed } from "../format";
import { AmountInput, Banner, Bar, InlineIcon, ShareImageButton, Money, PageHead, SectionHead, useAsync } from "../ui";
import { AboBanners, Bullets, DeltaList, GoalRings, RestTiles } from "./Parts";
import { ContractsEditor } from "./ContractsEditor";
import { Documents } from "./Documents";

interface StepProps {
  api: Api;
  month: string;
  view: CloseView;
  state: State;
  reload: () => Promise<void>;
  done: () => Promise<void>;
}

export function Abschluss(props: {
  api: Api;
  month: string;
  onMonth: (month: string) => void;
  onProgress: (progress: [number, number]) => void;
}) {
  const { api, month, onProgress } = props;
  const [view, setView] = useState<CloseView | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { error, run } = useAsync();

  const reload = useCallback(async () => {
    const [v, s] = await Promise.all([api.close(month), api.state()]);
    setView(v);
    setState(s);
    onProgress([v.steps.filter((st) => st.done).length, v.steps.length]);
    setOpen((current) => (current === null ? (v.steps.find((st) => !st.done)?.key ?? "") : current));
  }, [api, month, onProgress]);

  useEffect(() => {
    void run(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  const nav = (
    <>
      <button type="button" className="icon-btn small" onClick={() => props.onMonth(shiftMonth(month, -1))} aria-label="Vormonat">
        <i className="bi bi-chevron-left" />
      </button>
      <button type="button" className="icon-btn small" onClick={() => props.onMonth(shiftMonth(month, 1))} aria-label="Folgemonat">
        <i className="bi bi-chevron-right" />
      </button>
    </>
  );

  if (!view || !state) {
    return (
      <>
        <PageHead title={monthLabel(month)} nav={nav} />
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      </>
    );
  }

  const doneCount = view.steps.filter((s) => s.done).length;

  const toggle = (key: string, done: boolean) =>
    run(async () => {
      await api.saveMonth(month, { steps: { [key]: done } });
      await reload();
    });

  const finish = (key: string) => async () => {
    const index = view.steps.findIndex((s) => s.key === key);
    await api.saveMonth(month, { steps: { [key]: true } });
    await reload();
    setOpen(view.steps.slice(index + 1).find((s) => !s.done)?.key ?? "");
  };

  return (
    <>
      <PageHead title={monthLabel(month)} meta={`${doneCount}/${view.steps.length}`} nav={nav} />
      <Bar value={doneCount / view.steps.length} />
      {error && <p className="error">{error}</p>}
      <div className="list">
        {view.steps.map((s, i) => {
          const isOpen = open === s.key;
          const stepProps: StepProps = { api, month, view, state, reload, done: finish(s.key) };
          return (
            <div key={s.key} className={`row ${s.done ? "checked" : ""} ${isOpen ? "open" : ""}`}>
              <button
                type="button"
                className="check"
                aria-label={s.done ? "als offen markieren" : "als erledigt markieren"}
                onClick={() => void toggle(s.key, !s.done)}
              >
                <i className="bi bi-check-lg" />
              </button>
              <div className="row-main">
                <button type="button" className="row-line" onClick={() => setOpen(isOpen ? "" : s.key)}>
                  <span className="name">{s.label}</span>
                  <StepChip stepKey={s.key} view={view} />
                  <span className="mono step-no">{i + 1}</span>
                  <i className="bi bi-chevron-down chevron" />
                </button>
                {isOpen && (
                  <div className="detail">
                    <StepBody stepKey={s.key} {...stepProps} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Kurzinfo rechts in der Zeile, damit man den Stand ohne Aufklappen sieht. */
function StepChip({ stepKey, view }: { stepKey: string; view: CloseView }) {
  const r = view.result;
  const hk = view.goals.find((g) => g.account === "hohe_kante");
  let chip: ReactNode = null;
  if (stepKey === "budgets_eintragen" && r) chip = <span className={`chip ${r.bilanz >= 0 ? "ok" : "hot"}`}>{signed(r.bilanz)}</span>;
  if (stepKey === "ueberweisen" && r) {
    const sum = Object.values(r.transfers).reduce((a, b) => a + b, 0);
    chip = <span className="chip">{sum > 0 ? eur(sum, true) : "nichts"}</span>;
  }
  if (stepKey === "spareinlagen" && hk && view.balances.hohe_kante !== undefined)
    chip = <span className="chip">{hk.missing > 0 ? `fehlt ${eur(hk.missing, true)}` : "voll"}</span>;
  if (stepKey === "vertraege") {
    const unchecked = view.abos.filter((a) => !a.check).length;
    if (unchecked > 0) chip = <span className="chip hot">{unchecked} Abos prüfen</span>;
    else if (view.ending_soon.length > 0) chip = <span className="chip hot">{view.ending_soon.length} endet bald</span>;
    else if (view.abos.length > 0) chip = <span className="chip">{view.abos.length} Abos · {eur(view.abos.reduce((s, a) => s + a.monthly, 0), true)}</span>;
  }
  if (stepKey === "budgets_kalkulieren")
    chip =
      view.cut_options.length > 0 ? <span className="chip hot">über Grenze</span> : <span className="chip">Grenze {eur(view.limit, true)}</span>;
  if (stepKey === "etf" && view.etf_transfer !== null)
    chip = <span className={`chip ${view.etf_transfer > 0 ? "ok" : ""}`}>{view.etf_transfer > 0 ? eur(view.etf_transfer, true) : "nichts"}</span>;
  if (stepKey === "delta_log" && view.delta?.deltas.alles !== undefined)
    chip = <span className={`chip ${view.delta.deltas.alles >= 0 ? "ok" : "hot"}`}>{signed(view.delta.deltas.alles)}</span>;
  return chip;
}

function StepBody(props: StepProps & { stepKey: string }) {
  switch (props.stepKey) {
    case "budgets_eintragen":
      return <BudgetsEintragen {...props} />;
    case "ueberweisen":
      return <Ueberweisen {...props} />;
    case "spareinlagen":
      return <Spareinlagen {...props} />;
    case "vertraege":
      return <Vertraege {...props} />;
    case "budgets_kalkulieren":
      return <BudgetsKalkulieren {...props} />;
    case "etf":
      return <Etf {...props} />;
    case "entgelt":
      return <Entgelt {...props} />;
    case "delta_log":
      return <DeltaLog {...props} />;
    case "check_up":
      return <MonthCheckUp {...props} />;
    default:
      return null;
  }
}

function DoneButton({
  onDone,
  disabled,
  label = "Erledigt",
  extra,
}: {
  onDone: () => Promise<void>;
  disabled?: boolean;
  label?: string;
  extra?: ReactNode;
}) {
  const { busy, error, run } = useAsync();
  return (
    <div className="actions">
      {error && <span className="error small">{error}</span>}
      {extra}
      <button type="button" className="btn primary" disabled={busy || disabled} onClick={() => void run(onDone)}>
        <i className="bi bi-check-lg" /> {label}
      </button>
    </div>
  );
}

// 1 ------------------------------------------------------------------------- //
function BudgetsEintragen({ api, month, view, reload, done }: StepProps) {
  const [life, setLife] = useState<number | null>(view.spent.life);
  const [fun, setFun] = useState<number | null>(view.spent.fun);
  const r = view.result;
  const dirty = life !== view.spent.life || fun !== view.spent.fun;
  return (
    <>
      <p>Ausgaben für {monthLabel(month)} aus Finanzguru.</p>
      <div className="grid2">
        <AmountInput label={`LIFE · Budget ${eur(view.budget?.life, true)}`} value={life} onChange={setLife} />
        <AmountInput label={`FUN · Budget ${eur(view.budget?.fun, true)}`} value={fun} onChange={setFun} />
      </div>
      {r && !dirty && (
        <table className="kv">
          <thead><tr><th>Budget</th><th>übrig</th></tr></thead>
          <tbody>
            <tr><td>LIFE übrig</td><td><Money value={r.life_rest} tone /></td></tr>
            <tr><td>FUN übrig</td><td><Money value={r.fun_rest} tone /></td></tr>
            <tr className="total"><td>Bilanz</td><td><Money value={r.bilanz} tone /></td></tr>
          </tbody>
        </table>
      )}
      <DoneButton
        disabled={life === null || fun === null}
        label={r && !dirty ? "Erledigt" : "Berechnen"}
        onDone={async () => {
          if (r && !dirty) return done();
          await api.saveMonth(month, { life_spent: life ?? undefined, fun_spent: fun ?? undefined });
          await reload();
        }}
      />
    </>
  );
}

// 2 ------------------------------------------------------------------------- //
function Ueberweisen({ view, done }: StepProps) {
  if (!view.result) return <p>Erst die Ausgaben eintragen.</p>;
  const transfers = Object.entries(view.result.transfers).filter(([, v]) => v > 0);
  return (
    <>
      {transfers.length === 0 ? (
        <Banner icon="bi-info-circle">Bilanz {signed(view.result.bilanz)}. Verteilt werden nur Überschüsse, diesen Monat geht nichts raus.</Banner>
      ) : (
        <>
          <p>In quirion bzw. der Banking-App überweisen:</p>
          <table className="kv">
            <thead><tr><th>Konto</th><th>Betrag</th></tr></thead>
            <tbody>
              {transfers.map(([acc, amount]) => (
                <tr key={acc}><td>{accountLabel(acc)}</td><td><Money value={amount} /></td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <DoneButton onDone={done} label={transfers.length ? "Alles überwiesen" : "Erledigt"} />
    </>
  );
}

// 3 ------------------------------------------------------------------------- //
const SAVINGS = ["hohe_kante", "quatschgeld", "elternzeit", "urlaub"];

function BalanceInputs({ api, month, view, reload, accounts }: StepProps & { accounts: string[] }) {
  const [values, setValues] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(accounts.map((a) => [a, view.balances[a] ?? null])),
  );
  const { busy, error, run } = useAsync();
  const dirty = accounts.some((a) => (values[a] ?? undefined) !== view.balances[a]);
  return (
    <>
      <div className="grid3">
        {accounts.map((acc) => (
          <AmountInput
            key={acc}
            label={accountLabel(acc)}
            value={values[acc]}
            hint={view.previous_balances[acc] !== undefined ? `Vormonat ${eur(view.previous_balances[acc], true)}` : "neu"}
            onChange={(v) => setValues((cur) => ({ ...cur, [acc]: v }))}
          />
        ))}
      </div>
      {dirty && (
        <div className="actions start">
          {error && <span className="error small">{error}</span>}
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const balances = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Record<string, number>;
                await api.saveMonth(month, { balances });
                await reload();
              })
            }
          >
            Kontostände speichern
          </button>
        </div>
      )}
    </>
  );
}

function Spareinlagen(props: StepProps) {
  const { view, done } = props;
  return (
    <>
      <BalanceInputs {...props} accounts={SAVINGS} />
      <table className="kv">
        <thead><tr><th>Ziel</th><th>Soll</th><th>Haben</th><th>Fehlt</th></tr></thead>
        <tbody>
          {view.goals.map((g) => (
            <tr key={g.account}>
              <td>{g.name}</td>
              <td><Money value={g.soll} round /></td>
              <td><Money value={g.haben} round /></td>
              <td>{g.missing > 0 ? <Money value={g.missing} round /> : <span className="pos">voll</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <DoneButton onDone={done} />
    </>
  );
}

// 4 (Verträge vor Budgets: die Grenze hängt an den Fixkosten) --------------- //
function Vertraege({ api, month, view, state, reload, done }: StepProps) {
  const { busy, error, run } = useAsync();
  const open = view.abos.filter((a) => !a.check);
  const keep = (id: string) =>
    run(async () => {
      await api.saveMonth(month, { abo_checks: { [id]: "keep" } });
      await reload();
    });
  const cancel = (id: string) =>
    run(async () => {
      const contract = state.contracts.find((c) => c.id === id);
      if (contract) await api.saveContract({ ...contract, active: false });
      await api.saveMonth(month, { abo_checks: { [id]: "cancelled" } });
      await reload();
    });
  return (
    <>
      {view.abos.length > 0 && (
        <>
          <SectionHead extra={<span className="mono muted">{eur(view.abos.reduce((s, a) => s + a.monthly, 0), true)} / Monat</span>}>
            Abos prüfen
          </SectionHead>
          {error && <p className="error small">{error}</p>}
          {view.abos.map((a) => (
            <div key={a.id} className="abo-check">
              <span className="name">{a.name}</span>
              <span className="mono muted">{eur(a.monthly)}</span>
              {a.check ? (
                <span className="chip ok">behalten</span>
              ) : (
                <>
                  <button type="button" className="btn" disabled={busy} onClick={() => void keep(a.id)}>
                    Behalten
                  </button>
                  <button type="button" className="btn danger" disabled={busy} onClick={() => void cancel(a.id)}>
                    Gekündigt
                  </button>
                </>
              )}
            </div>
          ))}
        </>
      )}
      <p>
        Fixkosten <strong>{eur(view.fixed_costs)}</strong> bei {eur(view.income_total, true)} Einkommen.
      </p>
      <ContractsEditor api={api} contracts={state.contracts} incomeTotal={view.income_total} endingSoon={view.ending_soon} onChange={reload} />
      <DoneButton onDone={done} disabled={open.length > 0} label={open.length > 0 ? `Noch ${open.length} Abo${open.length > 1 ? "s" : ""} prüfen` : "Erledigt"} />
    </>
  );
}

// 5 ------------------------------------------------------------------------- //
function BudgetsKalkulieren({ api, view, reload, done }: StepProps) {
  const planned = view.planned_budget;
  const [life, setLife] = useState<number | null>(planned?.life ?? null);
  const [fun, setFun] = useState<number | null>(planned?.fun ?? null);
  const [formKey, setFormKey] = useState(0);
  const { busy, error, run } = useAsync();
  const apply = (l: number, f: number) =>
    run(async () => {
      await api.saveBudget(view.planned_for, l, f);
      setLife(l);
      setFun(f);
      setFormKey((k) => k + 1);
      await reload();
    });
  const total = (planned?.life ?? 0) + (planned?.fun ?? 0);
  const changed = life !== planned?.life || fun !== planned?.fun;
  return (
    <>
      <p>
        Grenze für {monthLabel(view.planned_for)}: {eur(view.income_total, true)} Einkommen − {eur(view.fixed_costs, true)} Fixkosten ={" "}
        <strong>{eur(view.limit)}</strong>
      </p>
      {view.cut_options.length > 0 ? (
        <>
          <Banner icon="bi-exclamation-triangle" warn>
            LIFE + FUN liegen bei {eur(total, true)}, also {eur(total - view.limit, true)} über der Grenze. Welche Variante?
          </Banner>
          <div className="options">
            {view.cut_options.map((o) => (
              <button key={o.key} type="button" className="option" disabled={busy} onClick={() => void apply(o.life, o.fun)}>
                <span>{o.label}</span>
                <span className="mono">LIFE {eur(o.life, true)} · FUN {eur(o.fun, true)}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <Banner icon="bi-check-circle">
          LIFE {eur(planned?.life, true)} + FUN {eur(planned?.fun, true)} passen, {eur(view.limit - total, true)} Luft. Danach in Finanzguru übernehmen.
        </Banner>
      )}
      <div className="grid2" key={formKey}>
        <AmountInput label="LIFE" value={life} onChange={setLife} />
        <AmountInput label="FUN" value={fun} onChange={setFun} />
      </div>
      <div className="actions">
        {error && <span className="error small">{error}</span>}
        {changed && (
          <button type="button" className="btn" disabled={busy || life === null || fun === null} onClick={() => void apply(life ?? 0, fun ?? 0)}>
            Budget speichern
          </button>
        )}
      </div>
      <DoneButton onDone={done} disabled={view.cut_options.length > 0} />
    </>
  );
}

// 6 ------------------------------------------------------------------------- //
function Etf({ view, done }: StepProps) {
  const hk = view.goals.find((g) => g.account === "hohe_kante");
  return (
    <>
      {view.etf_transfer && view.etf_transfer > 0 ? (
        <Banner icon="bi-arrow-right-circle">
          Die Hohe Kante ist voll: <strong>{eur(view.etf_transfer)}</strong> auf den ETF überweisen.
        </Banner>
      ) : (
        <p>Hohe Kante noch nicht voll, es fehlen {eur(hk?.missing, true)}. Nichts zu tun.</p>
      )}
      <DoneButton onDone={done} label={view.etf_transfer ? "Überwiesen" : "Erledigt"} />
    </>
  );
}

// 7 ------------------------------------------------------------------------- //
function Entgelt({ api, month, done }: StepProps) {
  return (
    <>
      <Documents api={api} month={month} />
      <DoneButton onDone={done} />
    </>
  );
}

// 8 ------------------------------------------------------------------------- //
const ALL_ACCOUNTS = ["etf", "giro", "urlaub", "hohe_kante", "quatschgeld", "elternzeit"];

function DeltaLog(props: StepProps) {
  const { view, done } = props;
  const delta = view.delta;
  return (
    <>
      <BalanceInputs {...props} accounts={ALL_ACCOUNTS} />
      {delta && (
        <table className="kv">
          <thead><tr><th>Konto</th><th>Stand</th><th>Δ</th></tr></thead>
          <tbody>
            {ALL_ACCOUNTS.filter((a) => delta.balances[a] !== undefined).map((a) => (
              <tr key={a}>
                <td>{accountLabel(a)}</td>
                <td>{eur(delta.balances[a], true)}</td>
                <td className={(delta.deltas[a] ?? 0) < 0 ? "neg" : "pos"}>{delta.deltas[a] === undefined ? "neu" : signed(delta.deltas[a])}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Alles</td>
              <td>{eur(delta.alles, true)}</td>
              <td className={(delta.deltas.alles ?? 0) < 0 ? "neg" : "pos"}>{signed(delta.deltas.alles)}</td>
            </tr>
          </tbody>
        </table>
      )}
      <DoneButton onDone={done} />
    </>
  );
}

// 9 ------------------------------------------------------------------------- //
/** Einschätzung der Ausgaben, gemessen an der Bilanz im Verhältnis zum Gesamtbudget. */
export function spendingVerdict(bilanz: number, budget: number): { text: string; warn: boolean } {
  const share = budget ? bilanz / budget : 0;
  if (share > 0.02) return { text: "Unter Budget, sehr gut gespart.", warn: false };
  if (share >= -0.02) return { text: "Rund um die Budgetgrenze, alles okay.", warn: false };
  if (share >= -0.1) return { text: "Leicht über Budget, nächsten Monat bitte sparsamer.", warn: true };
  return { text: "Achtung, wir leben weit über Budget.", warn: true };
}

/** Knopf für den KI-Rückblick. Claude wird nur hier gefragt, nie im Hintergrund. */
function ReviewButton({ api, month, reload, again }: { api: Api; month: string; reload: () => Promise<void>; again?: boolean }) {
  const { busy, error, run } = useAsync();
  const write = () =>
    run(async () => {
      await api.rueckblick(month);
      await reload();
    });
  if (again)
    return (
      <>
        {error && <span className="error small">{error}</span>}
        <button
          type="button"
          className="icon-btn"
          disabled={busy}
          onClick={() => void write()}
          aria-label="Rückblick neu schreiben"
          title="Rückblick neu schreiben"
        >
          {busy ? <span className="spinner" aria-hidden="true" /> : <i className="bi bi-arrow-repeat" />}
        </button>
      </>
    );
  return (
    <>
      <button type="button" className="action-card" disabled={busy} onClick={() => void write()}>
        <i className="bi bi-stars" />
        <span>
          {busy ? "Claude schreibt den Rückblick …" : "Rückblick schreiben lassen"}
          <small className="action-sub">Vergleich mit dem Vormonat: Ausgaben, Verträge, Fixkosten, Vermögen</small>
        </span>
        {busy ? <span className="spinner" aria-hidden="true" /> : <i className="bi bi-chevron-right" />}
      </button>
      {error && <p className="error small">{error.replace(/ \(\d+ bei .*\)$/, "")}</p>}
    </>
  );
}

function MonthCheckUp({ api, month, view, reload, done }: StepProps) {
  const captureRef = useRef<HTMLDivElement>(null);
  const r = view.result;
  if (!r || !view.budget) return <p>Erst die Ausgaben eintragen.</p>;
  const b = view.budget;
  const transfers = Object.entries(r.transfers);
  const review = view.rueckblick;
  return (
    <>
      {!review && <ReviewButton api={api} month={month} reload={reload} />}
      <div ref={captureRef} className="capture">
      <div className="checkup-title">Abschluss {monthLabel(view.month)}</div>
      {(() => {
        const verdict = spendingVerdict(r.bilanz, b.life + b.fun);
        return (
          <Banner icon={verdict.warn ? "bi-exclamation-triangle" : "bi-check-circle"} warn={verdict.warn}>
            {verdict.text}
          </Banner>
        );
      })()}
      {review && (
        <div className="review">
          <div className="review-head">
            <InlineIcon icon="bi-stars" className="banner-icon" /> Rückblick
          </div>
          {review.saetze.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
        </div>
      )}
      <RestTiles
        lines={[
          { name: "LIFE", rest: r.life_rest, budget: b.life, ok: r.life_rest >= 0 },
          { name: "FUN", rest: r.fun_rest, budget: b.fun, ok: r.fun_rest >= 0 },
          { name: "Total", rest: r.bilanz, budget: b.life + b.fun, ok: r.bilanz >= 0 },
        ]}
      />
      {view.delta && <DeltaList deltas={view.delta.deltas} balances={view.delta.balances} />}
      <GoalRings goals={view.goals} />
      <AboBanners abos={view.abos} />
      <Bullets
        items={[
          r.bilanz > 0
            ? `${eur(r.bilanz, true)} Überschuss → ${transfers.map(([a, v]) => `${accountLabel(a)} ${eur(v, true)}`).join(", ")}`
            : `${eur(Math.abs(r.bilanz), true)} über Budget → nichts überwiesen`,
          view.planned_budget &&
            `Ab ${monthLabel(view.planned_for)}: LIFE ${eur(view.planned_budget.life, true)}, FUN ${eur(view.planned_budget.fun, true)}`,
          view.delta && `Vermögen ${eur(view.delta.alles, true)} (${signed(view.delta.deltas.alles)})`,
        ]}
      />
      </div>
      <DoneButton
        onDone={done}
        label="Abschluss fertig"
        extra={
          <>
            {review && <ReviewButton api={api} month={month} reload={reload} again />}
            <ShareImageButton
              target={captureRef}
              filename={`abschluss-${view.month}.png`}
              version={JSON.stringify([view.result, view.delta, view.goals, view.abos, view.planned_budget, review])}
            />
          </>
        }
      />
    </>
  );
}
