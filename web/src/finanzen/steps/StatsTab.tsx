import { useEffect, useState } from "react";

import type { Api, StatsView } from "../api";
import { eur, monthLabel, percent } from "../format";
import { Banner, PageHead, SectionHead, useAsync } from "../ui";
import { Tile } from "./Parts";
import { WealthChart } from "./WealthChart";

const RANGES = { "2023-01": "Seit 2023", "2025-01": "2 Jahre", "2026-01": "Dieses Jahr" } as const;

export function StatsTab({ api }: { api: Api }) {
  const [stats, setStats] = useState<StatsView | null>(null);
  const [from, setFrom] = useState<keyof typeof RANGES>("2023-01");
  const { error, run } = useAsync();

  useEffect(() => {
    void run(async () => setStats(await api.stats()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!stats) {
    return (
      <>
        <PageHead title="Statistik" />
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      </>
    );
  }
  const maxCategory = Math.max(...stats.categories.map((c) => c.monthly), 1);

  return (
    <>
      <PageHead title="Statistik" />

      <SectionHead>Vermögen</SectionHead>
      <div className="seg seg-small">
        {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((r) => (
          <button key={r} type="button" className={r === from ? "active" : ""} onClick={() => setFrom(r)}>
            {RANGES[r]}
          </button>
        ))}
      </div>
      <WealthChart rows={stats.wealth} from={from} />

      <SectionHead extra={<span className="mono muted">{eur(stats.fixed_total, true)} / Monat</span>}>Fixkosten</SectionHead>
      <div className="hbars">
        {stats.categories.map((c) => (
          <div key={c.category} className="hbar">
            <div className="hbar-line">
              <span>{c.category}</span>
              <span className="mono">
                {eur(c.monthly, true)} <span className="muted">· {percent(c.monthly / stats.fixed_total)}</span>
              </span>
            </div>
            <div className="hbar-track">
              <div className="hbar-fill" style={{ width: `${(c.monthly / maxCategory) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>

      <SectionHead extra={stats.accuracy_from && <span className="mono muted">seit {monthLabel(stats.accuracy_from)}</span>}>
        Budget-Treffsicherheit
      </SectionHead>
      <div className="tiles tiles-2">
        {stats.accuracy.map((a) => (
          <Tile
            key={a.name}
            label={a.name}
            value={`${a.in_budget} / ${a.months}`}
            sub={
              <>
                Monate im Budget
                <br />Ø {a.avg_rest >= 0 ? `${eur(a.avg_rest, true)} übrig` : `${eur(-a.avg_rest, true)} drüber`}
              </>
            }
            dot={a.months > 0 ? a.avg_rest >= 0 : undefined}
          />
        ))}
      </div>
      {stats.shift ? (
        <Banner icon="bi-arrow-left-right" warn>
          {stats.shift.from} hat im Schnitt Luft, {stats.shift.to} liegt drüber. Vorschlag: {eur(stats.shift.amount, true)} von{" "}
          {stats.shift.from} zu {stats.shift.to} schieben.
        </Banner>
      ) : (
        stats.accuracy.some((a) => a.months > 0) && <Banner icon="bi-check-circle">Die Aufteilung LIFE/FUN passt.</Banner>
      )}
    </>
  );
}
