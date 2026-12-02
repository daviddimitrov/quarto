import { useEffect, useRef, useState } from "react";

import type { Api, YearView } from "../api";
import { eur, monthLabel, signed } from "../format";
import { yearBars } from "../charts";
import { InlineIcon, PageHead, ShareImageButton, useAsync } from "../ui";

export function YearTab({ api }: { api: Api }) {
  const [years, setYears] = useState<number[] | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [view, setView] = useState<YearView | null>(null);
  const { error, run } = useAsync();
  const captureRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void run(async () => {
      const list = (await api.years()).map(Number);
      setYears(list);
      setYear(list[0] ?? null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  useEffect(() => {
    if (year === null) return;
    setView(null);
    void run(async () => setView(await api.year(year)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, year]);

  if (years !== null && years.length === 0) {
    return (
      <>
        <PageHead title="Jahresrückblick" />
        <p className="muted">
          Den Jahresrückblick gibt es nach dem Dezember-Abschluss.
        </p>
      </>
    );
  }

  return (
    <>
      <PageHead title="Jahresrückblick" />
      {years && years.length > 1 && (
        <div className="seg seg-small">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              className={y === year ? "active" : ""}
              onClick={() => setYear(y)}
            >
              {y}
            </button>
          ))}
        </div>
      )}
      {!view ? (
        <p className={error ? "error" : "loading"}>{error ?? "Lade …"}</p>
      ) : (
        <YearCard view={view} captureRef={captureRef} />
      )}
      {view && (
        <div className="actions">
          <ShareImageButton
            target={captureRef}
            filename={`jahresrueckblick-${view.year}.png`}
            version={JSON.stringify(view)}
          />
        </div>
      )}
    </>
  );
}

function YearCard({
  view,
  captureRef,
}: {
  view: YearView;
  captureRef: React.RefObject<HTMLDivElement>;
}) {
  const bars = view.results.length ? yearBars(view.year, view.results) : [];
  const plus = view.wealth_plus;
  const diff =
    plus !== null && view.prev_wealth_plus !== null
      ? plus - view.prev_wealth_plus
      : null;

  return (
    <div ref={captureRef} className="capture wrapped">
      <div className="wrapped-head">
        <span className="eyebrow">Jahresrückblick</span>
        <span className="wrapped-year">{view.year}</span>
      </div>

      {plus !== null && (
        <div className="wrapped-hero">
          <div className="muted">
            Euer Vermögen ist {plus >= 0 ? "gewachsen um" : "geschrumpft um"}
          </div>
          <div className={`wrapped-big ${plus < 0 ? "neg" : ""}`}>
            {signed(plus)}
          </div>
          {view.wealth_start !== null && view.wealth_end !== null && (
            <div className="mono faint">
              {eur(view.wealth_start, true)} → {eur(view.wealth_end, true)}
            </div>
          )}
          {diff !== null && (
            <div className={`wrapped-diff ${diff < 0 ? "neg" : ""}`}>
              <InlineIcon
                icon={diff >= 0 ? "bi-arrow-up-right" : "bi-arrow-down-right"}
                size={12}
              />
              {eur(Math.abs(diff), true)} {diff >= 0 ? "mehr" : "weniger"} als{" "}
              {Number(view.year) - 1}
            </div>
          )}
        </div>
      )}

      <div className="wrapped-grid">
        <Stat
          icon="bi-piggy-bank"
          color="#00a888"
          label={view.yearly_only ? "Budget-Bilanz" : "Aus Budgets gespart"}
          value={
            view.yearly_only
              ? signed(view.total_bilanz)
              : eur(view.transferred, true)
          }
        />
        <Stat
          icon="bi-bullseye"
          color="#e24d8b"
          label="Im Budget"
          value={
            view.yearly_only ? "–" : `${view.in_budget} von ${view.months}`
          }
          sub={
            view.yearly_only
              ? "nur Jahreswerte"
              : view.streak > 1
                ? `${view.streak} Monate am Stück`
                : "Monaten"
          }
        />
        {view.etf_plus !== null && (
          <Stat
            icon="bi-graph-up-arrow"
            color="#338ced"
            label="ETF"
            value={signed(view.etf_plus)}
          />
        )}
        {view.hohe_kante_plus !== null && (
          <Stat
            icon="bi-shield-check"
            color="#e76624"
            label="Hohe Kante"
            value={signed(view.hohe_kante_plus)}
          />
        )}
      </div>

      {bars.length > 0 && (
        <div className="wrapped-section">
          <div className="eyebrow">Bilanz je Monat</div>
          <div className="ybars" role="img" aria-label="Budget-Bilanz je Monat">
            {bars.map((b) => {
              const best = b.month === view.best?.month;
              const worst =
                b.month === view.worst?.month &&
                b.value !== null &&
                b.value < 0;
              return (
                <div
                  key={b.month}
                  className={`ybar ${best ? "best" : ""}`}
                  title={
                    b.value === null
                      ? monthLabel(b.month)
                      : `${monthLabel(b.month)}: ${signed(b.value)}`
                  }
                >
                  <div className="ybar-pos">
                    {b.value !== null && b.value > 0 && (
                      <div
                        className="fill pos"
                        style={{ height: `${b.share * 100}%` }}
                      />
                    )}
                  </div>
                  <div className="ybar-neg">
                    {b.value !== null && b.value < 0 && (
                      <div
                        className="fill neg"
                        style={{ height: `${b.share * 100}%` }}
                      />
                    )}
                  </div>
                  <span className={best || worst ? "hl" : ""}>{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="wrapped-list">
        {view.best && (
          <Highlight
            icon="bi-trophy"
            label="Bester Monat"
            value={`${monthLabel(view.best.month).split(" ")[0]} · ${signed(view.best.bilanz)}`}
          />
        )}
        {view.worst && view.worst.month !== view.best?.month && (
          <Highlight
            icon="bi-cloud-drizzle"
            label="Härtester Monat"
            value={`${monthLabel(view.worst.month).split(" ")[0]} · ${signed(view.worst.bilanz)}`}
          />
        )}
        {view.avg_life !== null && (
          <Highlight
            icon="bi-basket"
            label="Ø LIFE / FUN"
            value={`${eur(view.avg_life, true)} / ${eur(view.avg_fun, true)}`}
          />
        )}
      </div>

      <div className="wrapped-foot">
        <img src="/logo-64.png" alt="" width="14" height="14" />
        Haushaltsgeld
      </div>
    </div>
  );
}

function Stat(props: {
  icon: string;
  color: string;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div
      className="wstat"
      style={{ "--c": props.color } as React.CSSProperties}
    >
      <InlineIcon icon={props.icon} size={16} className="wstat-icon" />
      <div className="wstat-label">{props.label}</div>
      <div className="wstat-value">{props.value}</div>
      {props.sub && <div className="wstat-sub">{props.sub}</div>}
    </div>
  );
}

function Highlight(props: { icon: string; label: string; value: string }) {
  return (
    <div className="whl">
      <InlineIcon icon={props.icon} className="whl-icon" />
      <span>{props.label}</span>
      <span className="mono">{props.value}</span>
    </div>
  );
}
