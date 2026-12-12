import { useEffect, useState } from "react";

import { accountLabel, type Api, type HistoryView } from "../api";
import { eur, signed } from "../format";
import { PageHead, SectionHead, useAsync } from "../ui";

const ACCOUNTS = ["etf", "hohe_kante", "urlaub", "quatschgeld", "elternzeit", "rosa", "giro"];
const GRANULARITY = { month: "Monat", quarter: "Quartal", year: "Jahr" } as const;
type Granularity = keyof typeof GRANULARITY;

export function HistoryTab({ api }: { api: Api }) {
  const [view, setView] = useState<HistoryView | null>(null);
  const [granularity, setGranularity] = useState<Granularity>("month");
  const { error, run } = useAsync();

  useEffect(() => {
    void run(async () => setView(await api.history()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!view) {
    return (
      <>
        <PageHead title="Historie" />
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      </>
    );
  }
  const rows = [...view[granularity]].reverse();

  return (
    <>
      <PageHead title="Historie" />
      <div className="seg seg-small">
        {(Object.keys(GRANULARITY) as Granularity[]).map((g) => (
          <button key={g} type="button" className={g === granularity ? "active" : ""} onClick={() => setGranularity(g)}>
            {GRANULARITY[g]}
          </button>
        ))}
      </div>

      <SectionHead>Delta Log</SectionHead>
      <div className="scroll">
        <table className="kv wide">
          <thead>
            <tr>
              <th>Zeitraum</th>
              <th>Alles</th>
              {ACCOUNTS.map((a) => (
                <th key={a}>{accountLabel(a)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.period}>
                <td className="mono">{r.period}</td>
                <td>
                  {eur(r.alles, true)}
                  <Delta value={r.deltas.alles} />
                </td>
                {ACCOUNTS.map((a) => (
                  <td key={a}>
                    {r.balances[a] === undefined ? <span className="muted">–</span> : eur(r.balances[a], true)}
                    <Delta value={r.deltas[a]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SectionHead extra={<span className="mono muted">Ø {view.averages.year}: LIFE {eur(view.averages.life, true)} · FUN {eur(view.averages.fun, true)}</span>}>
        Ausgaben
      </SectionHead>
      <table className="kv">
        <thead>
          <tr><th>Monat</th><th>LIFE</th><th>FUN</th><th>Summe</th></tr>
        </thead>
        <tbody>
          {[...view.spent].reverse().map((s) => (
            <tr key={s.month}>
              <td className="mono">{s.month}</td>
              <td>{eur(s.life, true)}</td>
              <td>{eur(s.fun, true)}</td>
              <td>{eur(s.life + s.fun, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Delta({ value }: { value: number | undefined }) {
  if (value === undefined) return null;
  return (
    <div className={`small ${value < 0 ? "neg" : "pos"}`} style={{ opacity: 0.85 }}>
      {signed(value)}
    </div>
  );
}
