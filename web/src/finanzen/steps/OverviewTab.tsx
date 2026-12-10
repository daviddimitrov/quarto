import { useCallback, useEffect, useState } from "react";

import { accountLabel, type Api, type Overview } from "../api";
import { eur, monthLabel, signed } from "../format";
import { Banner, PageHead, SectionHead, useAsync } from "../ui";
import { AboBanners, GoalRings, Tile } from "./Parts";

export type Target = "abschluss" | "checkup" | "aussenstaende" | "jahr";

export function OverviewTab({ api, onGo }: { api: Api; onGo: (target: Target) => void }) {
  const [view, setView] = useState<Overview | null>(null);
  const { error, run } = useAsync();

  const reload = useCallback(async () => {
    setView(await api.overview());
  }, [api]);

  useEffect(() => {
    void run(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  if (!view) {
    return (
      <>
        <PageHead title="Übersicht" />
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      </>
    );
  }

  const today = new Date(view.today);
  const a = view.action;

  return (
    <>
      <PageHead title="Übersicht" meta={today.toLocaleDateString("de-DE", { day: "numeric", month: "long" })} />

      {a.kind === "close" && (
        <button type="button" className="action-card" onClick={() => onGo("abschluss")}>
          <i className="bi bi-check2-square" />
          <span>
            <strong>Abschluss {monthLabel(a.month)}</strong>
            <span className="mono muted"> {a.done}/{a.total} erledigt</span>
          </span>
          <i className="bi bi-chevron-right" />
        </button>
      )}
      {a.kind === "check_up" && (
        <button type="button" className="action-card" onClick={() => onGo("checkup")}>
          <i className="bi bi-speedometer2" />
          <span>
            <strong>Check Up zur Monatsmitte</strong>
          </span>
          <i className="bi bi-chevron-right" />
        </button>
      )}
      {a.kind === "none" && <Banner icon="bi-check-circle">Alles erledigt für {monthLabel(a.month)}.</Banner>}
      {view.year_review && (
        <button type="button" className="action-card year-card" onClick={() => onGo("jahr")}>
          <i className="bi bi-stars" />
          <span>
            <strong>Jahresrückblick {view.year_review} ist da</strong>
            <span className="muted"> · Euer Jahr in Zahlen</span>
          </span>
          <i className="bi bi-chevron-right" />
        </button>
      )}

      <div className="tiles">
        <Tile
          label="Plus / Monat"
          value={eur(view.plus_per_month, true)}
          tone={view.plus_per_month < 0 ? "neg" : undefined}
          sub="nach Fixkosten & Budgets"
        />
        <Tile
          label="Vermögen"
          value={eur(view.wealth?.alles, true)}
          sub={view.wealth ? `${signed(view.wealth.delta)} · ${monthLabel(view.wealth.period).split(" ")[0]}` : undefined}
        />
        <Tile
          label="Außenstände"
          value={signed(view.debts.net)}
          tone={view.debts.net < 0 ? "neg" : undefined}
          sub={`+${eur(view.debts.owed_to_us, true)} / −${eur(view.debts.we_owe, true)}`}
        />
      </div>
      {Object.keys(view.savings).length > 0 && (
        <div className="savings-line">
          {Object.entries(view.savings).map(([a, v]) => (
            <span key={a}>
              {accountLabel(a)} <b>{eur(v, true)}</b>
            </span>
          ))}
        </div>
      )}

      {view.goals.length > 0 && <GoalRings goals={view.goals} />}

      {(view.ending_soon.length > 0 || view.abos.length > 0) && (
        <>
          <SectionHead>Hinweise</SectionHead>
          {view.ending_soon.map((c) => (
            <Banner key={c.id} icon="bi-calendar-x" warn>
              {c.name} endet am {new Date(c.ends).toLocaleDateString("de-DE")}.
            </Banner>
          ))}
          <AboBanners abos={view.abos} />
        </>
      )}

    </>
  );
}
