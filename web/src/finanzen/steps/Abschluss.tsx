import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { accountLabel, type Api, type CloseView, type MonthRecord, type State } from "../api";
import { eur, monthLabel, monthShort, monthToClose, shiftMonth, signed } from "../format";
import { Sheet } from "../../todo/Gluecksmomente";
import { AmountInput, Banner, Money, PageHead, SectionHead, ShareImageButton, useAsync } from "../ui";
import { AboBanners, Bullets, DeltaList, GoalRings, RestTiles } from "./Parts";
import { ContractsEditor } from "./ContractsEditor";
import { Documents } from "./Documents";
import "../../todo/tagebuch.css";
import "../../todo/auszeit.css";
import "../abschluss.css";

/** Schritte wie im Backend (api.py, STEPS), ein Monat ist fertig, wenn alle abgehakt sind. */
const STEPS = ["budgets_eintragen", "ueberweisen", "spareinlagen", "vertraege", "budgets_kalkulieren", "etf", "entgelt", "delta_log", "check_up"];

export interface AbschlussMonat {
  month: string;
  done: number;
  fertig: boolean;
}

/** Alle Abschlüsse, neuester zuerst: vom ersten Monat mit Ausgaben bis zum Vormonat, ohne Lücken. */
export function abschluesse(months: Record<string, MonthRecord>, today: Date): AbschlussMonat[] {
  const last = monthToClose(today);
  const begun = (r: MonthRecord) => r.life_spent != null || Object.values(r.steps ?? {}).some(Boolean);
  const first = Object.keys(months).filter((m) => m < last && begun(months[m])).sort((a, b) => a.localeCompare(b))[0] ?? last;
  // Monate aus der alten Google Sheet: Ausgaben, aber noch keine Schritte
  const seitQuarto = Object.keys(months).filter((m) => Object.values(months[m].steps ?? {}).some(Boolean)).sort((a, b) => a.localeCompare(b))[0] ?? last;
  const list: AbschlussMonat[] = [];
  for (let m = last; m >= first; m = shiftMonth(m, -1)) {
    const r = months[m];
    const done = STEPS.filter((s) => r?.steps?.[s]).length;
    const alt = m < seitQuarto && r?.life_spent != null;
    list.push({ month: m, done, fertig: alt || done === STEPS.length });
  }
  return list;
}

export function Abschluss({ api, onProgress }: { api: Api; onProgress: (progress: [number, number]) => void }) {
  const [state, setState] = useState<State | null>(null);
  const [offen, setOffen] = useState<{ month: string; wizard: boolean } | null>(null);
  const { error, run } = useAsync();

  const reload = useCallback(async () => {
    const s = await api.state();
    setState(s);
    const [neu] = abschluesse(s.months, new Date());
    onProgress([neu.fertig ? STEPS.length : neu.done, STEPS.length]);
  }, [api, onProgress]);

  useEffect(() => {
    void run(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  if (!state) {
    return (
      <>
        <PageHead title="Abschluss" />
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      </>
    );
  }

  const liste = abschluesse(state.months, new Date());
  const monat = liste.find((a) => a.month === offen?.month);
  const jahre = [...new Set(liste.map((a) => a.month.slice(0, 4)))];

  return (
    <>
      {monat?.fertig && !offen?.wizard ? (
        <Ergebnis api={api} month={monat.month} onBack={() => setOffen(null)} onEdit={() => setOffen({ month: monat.month, wizard: true })} />
      ) : (
        <>
          <PageHead title="Abschluss" />
          {error && <p className="error">{error}</p>}
          {jahre.map((jahr) => (
            <div key={jahr}>
              <SectionHead>{jahr}</SectionHead>
              <div className="list">
                {liste
                  .filter((a) => a.month.startsWith(jahr))
                  .map((a) => (
                    <button key={a.month} type="button" className={`row ab-monat ${a.fertig ? "fertig" : ""}`} onClick={() => setOffen({ month: a.month, wizard: !a.fertig })}>
                      <i className={`bi ${a.fertig ? "bi-check-lg" : ""}`} />
                      <span className="name">{monthLabel(a.month).split(" ")[0]}</span>
                      <span className={a.fertig ? "mono muted" : "chip hot"}>{a.fertig ? "erledigt" : a.done ? `${a.done} von ${STEPS.length}` : "offen"}</span>
                      <i className="bi bi-chevron-right" />
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </>
      )}
      {monat && offen?.wizard && (
        <Wizard
          api={api}
          monat={monat}
          onClose={() => {
            setOffen(null);
            void run(reload);
          }}
          onDone={async () => {
            await reload();
            setOffen({ month: monat.month, wizard: false });
          }}
        />
      )}
    </>
  );
}

// Fertiger Abschluss ----------------------------------------------------------- //
function Ergebnis({ api, month, onBack, onEdit }: { api: Api; month: string; onBack: () => void; onEdit: () => void }) {
  const [view, setView] = useState<CloseView | null>(null);
  const { error, run } = useAsync();
  useEffect(() => {
    window.scrollTo(0, 0);
    void run(async () => setView(await api.close(month)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, month]);
  const nav = (
    <button type="button" className="icon-btn small" onClick={onBack} aria-label="Alle Abschlüsse">
      <i className="bi bi-chevron-left" />
    </button>
  );
  return (
    <>
      <PageHead title={monthShort(month)} nav={nav} />
      {!view ? (
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      ) : (
        <>
          <Zusammenfassung view={view}>
            <button type="button" className="btn" onClick={onEdit}>
              <i className="bi bi-pencil" /> Bearbeiten
            </button>
          </Zusammenfassung>
        </>
      )}
    </>
  );
}

// Wizard ----------------------------------------------------------------------- //
interface SeiteProps {
  api: Api;
  month: string;
  view: CloseView;
  state: State;
  reload: () => Promise<CloseView>;
  /** Speichert die Antwort, hakt den Schritt ab und blättert weiter. */
  weiter: (patch?: Partial<MonthRecord>) => Promise<void>;
}

const SEITEN: Record<string, (props: SeiteProps) => ReactNode> = {
  budgets_eintragen: BudgetsEintragen,
  ueberweisen: Ueberweisen,
  spareinlagen: Spareinlagen,
  abos: Abos,
  vertraege: Vertraege,
  budgets_kalkulieren: BudgetsKalkulieren,
  etf: Etf,
  entgelt: Entgelt,
  delta_log: DeltaLog,
  check_up: Fertig,
};

/** Seite für Seite. Ein offener Abschluss geht dort weiter, wo er liegen blieb, ein fertiger beginnt vorn. */
function Wizard({ api, monat, onClose, onDone }: { api: Api; monat: AbschlussMonat; onClose: () => void; onDone: () => Promise<void> }) {
  const { month } = monat;
  // Beim Bearbeiten bleibt der Monat fertig, auch wenn man mittendrin aufhört
  const [fertig] = useState(monat.fertig);
  const [daten, setDaten] = useState<{ view: CloseView; state: State } | null>(null);
  const [seite, setSeite] = useState<string | null>(null);
  const { error, run } = useAsync();

  const reload = useCallback(async () => {
    const [view, state] = await Promise.all([api.close(month), api.state()]);
    setDaten({ view, state });
    return view;
  }, [api, month]);

  useEffect(() => {
    void run(async () => {
      const view = await reload();
      const erste = fertig ? undefined : view.steps.find((s) => !s.done)?.key;
      setSeite(erste === "vertraege" && view.abos.some((a) => !a.check) ? "abos" : (erste ?? STEPS[0]));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  const folge = Object.keys(SEITEN).filter((s) => s !== "abos" || daten?.state.contracts.some((c) => c.kind === "abo"));
  const nr = folge.indexOf(seite ?? "");

  const weiter = async (patch: Partial<MonthRecord> = {}) => {
    const letzte = seite === "check_up";
    const steps = letzte ? Object.fromEntries(STEPS.map((s) => [s, true])) : !fertig && seite && seite !== "abos" ? { [seite]: true } : undefined;
    if (steps || Object.keys(patch).length) await api.saveMonth(month, { ...patch, ...(steps && { steps }) });
    if (letzte) return onDone();
    await reload();
    setSeite(folge[nr + 1]);
  };

  const Seite = seite ? SEITEN[seite] : null;
  return (
    <Sheet label={`Abschluss ${monthLabel(month)}`} className="tb-sheet ab-sheet" onClose={onClose}>
      <div className="az-kopf">
        {nr > 0 && (
          <button type="button" aria-label="Zurück" onClick={() => setSeite(folge[nr - 1])}>
            <i className="bi bi-chevron-left" />
          </button>
        )}
        <div className="tb-schritte" role="img" aria-label={`Seite ${nr + 1} von ${folge.length}`}>
          {folge.map((s, i) => (
            <i key={s} className={i === nr ? "jetzt" : i < nr ? "on" : ""} />
          ))}
        </div>
      </div>
      {daten && Seite ? (
        <div className="az-seite" key={seite}>
          <p className="ab-wann">{monthLabel(month)}</p>
          <Seite api={api} month={month} {...daten} reload={reload} weiter={weiter} />
        </div>
      ) : (
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      )}
    </Sheet>
  );
}

function Weiter({ onClick, disabled, children = "Weiter" }: { onClick: () => Promise<unknown>; disabled?: boolean; children?: ReactNode }) {
  const { busy, error, run } = useAsync();
  return (
    <div className="az-unten">
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="tb-knopf" disabled={busy || disabled} onClick={() => void run(onClick)}>
        {children}
      </button>
    </div>
  );
}

function BudgetsEintragen({ view, weiter }: SeiteProps) {
  const [life, setLife] = useState<number | null>(view.spent.life);
  const [fun, setFun] = useState<number | null>(view.spent.fun);
  return (
    <>
      <h2>Wie viel wurde ausgegeben?</h2>
      <p>Die Zahlen stehen in Finanzguru.</p>
      <div className="ab-felder">
        <AmountInput label="LIFE" hint={`Budget ${eur(view.budget?.life, true)}`} value={life} onChange={setLife} />
        <AmountInput label="FUN" hint={`Budget ${eur(view.budget?.fun, true)}`} value={fun} onChange={setFun} />
      </div>
      <Weiter disabled={life === null || fun === null} onClick={() => weiter({ life_spent: life ?? undefined, fun_spent: fun ?? undefined })} />
    </>
  );
}

function Ueberweisen({ view, weiter }: SeiteProps) {
  const r = view.result;
  if (!r) return <p>Erst die Ausgaben eintragen.</p>;
  const transfers = Object.entries(r.transfers).filter(([, v]) => v > 0);
  return (
    <>
      <h2>{transfers.length ? "Ist der Überschuss überwiesen?" : "Diesen Monat ist nichts zu überweisen"}</h2>
      <table className="kv ab-tabelle">
        <thead><tr><th>Budget</th><th>übrig</th></tr></thead>
        <tbody>
          <tr><td>LIFE</td><td><Money value={r.life_rest} tone /></td></tr>
          <tr><td>FUN</td><td><Money value={r.fun_rest} tone /></td></tr>
          <tr className="total"><td>Bilanz</td><td><Money value={r.bilanz} tone /></td></tr>
        </tbody>
      </table>
      {transfers.length > 0 && (
        <>
          <table className="kv ab-tabelle">
            <thead><tr><th>Überweisen an</th><th>Betrag</th></tr></thead>
            <tbody>
              {transfers.map(([acc, amount]) => (
                <tr key={acc}><td>{accountLabel(acc)}</td><td><Money value={amount} /></td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <Weiter onClick={() => weiter()}>{transfers.length ? "Ja, alles überwiesen" : "Weiter"}</Weiter>
    </>
  );
}

/** Kontostände mit Vormonat und Veränderung, gespeichert wird beim Weiter. */
function Konten({ view, weiter, accounts }: SeiteProps & { accounts: string[] }) {
  const [values, setValues] = useState<Record<string, number | null>>(() => Object.fromEntries(accounts.map((a) => [a, view.balances[a] ?? null])));
  const hint = (acc: string) => {
    const vorher = view.previous_balances[acc];
    if (vorher === undefined) return "neu";
    const jetzt = values[acc];
    return `Vormonat ${eur(vorher, true)}${jetzt === null ? "" : `\n${signed(jetzt - vorher)}`}`;
  };
  return (
    <>
      <div className="ab-felder">
        {accounts.map((acc) => (
          <AmountInput key={acc} label={accountLabel(acc)} value={values[acc]} hint={hint(acc)} onChange={(v) => setValues((cur) => ({ ...cur, [acc]: v }))} />
        ))}
      </div>
      <Weiter onClick={() => weiter({ balances: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)) as Record<string, number> })} />
    </>
  );
}

function Spareinlagen(props: SeiteProps) {
  return (
    <>
      <h2>Wie viel liegt auf den Sparkonten?</h2>
      <Konten {...props} accounts={["hohe_kante", "quatschgeld", "elternzeit", "rosa", "urlaub"]} />
    </>
  );
}

function Abos({ api, month, view, state, reload, weiter }: SeiteProps) {
  const { busy, error, run } = useAsync();
  const open = view.abos.filter((a) => !a.check).length;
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
      <h2>Welche Abos bleiben?</h2>
      <p>Zusammen {eur(view.abos.reduce((s, a) => s + a.monthly, 0))} im Monat.</p>
      {error && <p className="error small">{error}</p>}
      <div className="ab-abos">
        {view.abos.map((a) => (
          <div key={a.id}>
            <b>{a.name}</b>
            <span className="mono muted">{eur(a.monthly)}</span>
            <button type="button" className={a.check === "keep" ? "on" : ""} aria-pressed={a.check === "keep"} disabled={busy} onClick={() => void keep(a.id)}>
              Behalten
            </button>
            <button type="button" disabled={busy} onClick={() => void cancel(a.id)}>
              Gekündigt
            </button>
          </div>
        ))}
      </div>
      <Weiter disabled={open > 0} onClick={() => weiter()}>
        {open > 0 ? `Noch ${open} Abo${open > 1 ? "s" : ""} prüfen` : "Weiter"}
      </Weiter>
    </>
  );
}

function Vertraege({ api, view, state, reload, weiter }: SeiteProps) {
  return (
    <>
      <h2>Stimmen die Verträge noch?</h2>
      <p>
        Fixkosten <strong>{eur(view.fixed_costs)}</strong> bei {eur(view.income_total, true)} Einkommen.
      </p>
      <ContractsEditor
        api={api}
        contracts={state.contracts}
        incomeTotal={view.income_total}
        endingSoon={view.ending_soon}
        onChange={async () => {
          await reload();
        }}
      />
      <Weiter onClick={() => weiter()}>Ja, weiter</Weiter>
    </>
  );
}

function BudgetsKalkulieren({ api, view, reload, weiter }: SeiteProps) {
  const planned = view.planned_budget;
  const [life, setLife] = useState<number | null>(planned?.life ?? null);
  const [fun, setFun] = useState<number | null>(planned?.fun ?? null);
  const [formKey, setFormKey] = useState(0);
  const total = (life ?? 0) + (fun ?? 0);
  const over = total > view.limit;
  const changed = life !== (planned?.life ?? null) || fun !== (planned?.fun ?? null);
  return (
    <>
      <h2>Passen die Budgets für {monthLabel(view.planned_for).split(" ")[0]}?</h2>
      <p>
        {eur(view.income_total, true)} Einkommen minus {eur(view.fixed_costs, true)} Fixkosten: Die Grenze liegt bei <strong>{eur(view.limit)}</strong>.
      </p>
      <div className="ab-felder" key={formKey}>
        <AmountInput label="LIFE" value={life} onChange={setLife} />
        <AmountInput label="FUN" value={fun} onChange={setFun} />
      </div>
      <Banner icon={over ? "bi-exclamation-triangle" : "bi-check-circle"} warn={over}>
        {over ? `${eur(total - view.limit, true)} über der Grenze.` : `Passt, ${eur(view.limit - total, true)} Luft. Danach in Finanzguru übernehmen.`}
      </Banner>
      {over && view.cut_options.length > 0 && (
        <div className="options">
          {view.cut_options.map((o) => (
            <button
              key={o.key}
              type="button"
              className="option"
              onClick={() => {
                setLife(o.life);
                setFun(o.fun);
                setFormKey(formKey + 1);
              }}
            >
              <span>{o.label}</span>
              <span className="mono">LIFE {eur(o.life, true)} · FUN {eur(o.fun, true)}</span>
            </button>
          ))}
        </div>
      )}
      <Weiter
        disabled={life === null || fun === null || over}
        onClick={async () => {
          if (changed) {
            await api.saveBudget(view.planned_for, life ?? 0, fun ?? 0);
            // Die Grenze rechnet der Server, er hat das letzte Wort
            if ((await reload()).cut_options.length > 0) return;
          }
          await weiter();
        }}
      />
    </>
  );
}

function Etf({ view, weiter }: SeiteProps) {
  const voll = !!view.etf_transfer && view.etf_transfer > 0;
  return (
    <>
      <h2>{voll ? "Ist das Geld auf dem ETF?" : "Für den ETF ist noch nichts übrig"}</h2>
      <p>
        {voll ? (
          <>
            Die Hohe Kante ist voll. Überweise <strong>{eur(view.etf_transfer)}</strong> auf den ETF.
          </>
        ) : (
          <>Der Hohen Kante fehlen noch {eur(view.goals.find((g) => g.account === "hohe_kante")?.missing, true)}.</>
        )}
      </p>
      <table className="kv ab-tabelle">
        <thead><tr><th>Ziel</th><th>Soll</th><th>Haben</th><th>Fehlt</th></tr></thead>
        <tbody>
          {view.goals.map((g, i) => (
            <tr key={i}>
              <td>{g.name}</td>
              <td><Money value={g.soll} round /></td>
              <td><Money value={g.haben} round /></td>
              <td>{g.missing > 0 ? <Money value={g.missing} round /> : <span className="pos">voll</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Weiter onClick={() => weiter()}>{voll ? "Ja, überwiesen" : "Weiter"}</Weiter>
    </>
  );
}

function Entgelt({ api, month, weiter }: SeiteProps) {
  return (
    <>
      <h2>Ist die Entgeltbescheinigung gespeichert?</h2>
      <Documents api={api} month={month} />
      <Weiter onClick={() => weiter()} />
    </>
  );
}

function DeltaLog(props: SeiteProps) {
  return (
    <>
      <h2>Stimmen alle Kontostände?</h2>
      <Konten {...props} accounts={["etf", "giro", "urlaub", "hohe_kante", "quatschgeld", "elternzeit", "rosa"]} />
    </>
  );
}

function Fertig({ view, weiter }: SeiteProps) {
  return (
    <>
      <Zusammenfassung view={view} />
      <Weiter onClick={() => weiter()}>Abschluss fertig</Weiter>
    </>
  );
}

/** Einschätzung der Ausgaben, gemessen an der Bilanz im Verhältnis zum Gesamtbudget. */
export function spendingVerdict(bilanz: number, budget: number): { text: string; warn: boolean } {
  const share = budget ? bilanz / budget : 0;
  if (share > 0.02) return { text: "Unter Budget, sehr gut gespart.", warn: false };
  if (share >= -0.02) return { text: "Rund um die Budgetgrenze, alles okay.", warn: false };
  if (share >= -0.1) return { text: "Leicht über Budget, nächsten Monat bitte sparsamer.", warn: true };
  return { text: "Achtung, wir leben weit über Budget.", warn: true };
}

/** Der Abschluss selbst, darunter die Knöpfe: children und Teilen. */
function Zusammenfassung({ view, children }: { view: CloseView; children?: ReactNode }) {
  const captureRef = useRef<HTMLDivElement>(null);
  const r = view.result;
  if (!r || !view.budget)
    return (
      <>
        <p>Erst die Ausgaben eintragen.</p>
        <div className="actions">{children}</div>
      </>
    );
  const b = view.budget;
  const verdict = spendingVerdict(r.bilanz, b.life + b.fun);
  return (
    <>
      <div ref={captureRef} className="capture">
      <div className="checkup-title">Abschluss {monthLabel(view.month)}</div>
      <Banner icon={verdict.warn ? "bi-exclamation-triangle" : "bi-check-circle"} warn={verdict.warn}>
        {verdict.text}
      </Banner>
      <RestTiles
        bigLast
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
            ? `${eur(r.bilanz, true)} Überschuss → ${Object.entries(r.transfers).map(([a, v]) => `${accountLabel(a)} ${eur(v, true)}`).join(", ")}`
            : `${eur(Math.abs(r.bilanz), true)} über Budget → nichts überwiesen`,
          view.planned_budget &&
            `Ab ${monthLabel(view.planned_for)}: LIFE ${eur(view.planned_budget.life, true)}, FUN ${eur(view.planned_budget.fun, true)}`,
          view.delta && `Vermögen ${eur(view.delta.alles, true)} (${signed(view.delta.deltas.alles)})`,
        ]}
      />
      </div>
      <div className="actions">
        {children}
        <ShareImageButton target={captureRef} filename={`abschluss-${view.month}.png`} version={JSON.stringify(view)} />
      </div>
    </>
  );
}
