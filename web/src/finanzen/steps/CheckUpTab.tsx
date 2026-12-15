import { useEffect, useRef, useState } from "react";

import type { Api, CheckUpView } from "../api";
import { midMonthVerdict } from "../verdict";
import { monthLabel } from "../format";
import { AmountInput, Banner, ShareImageButton, PageHead, useAsync } from "../ui";
import { AboBanners, RestTiles } from "./Parts";

/** Zwischenstand im laufenden Monat: müssen wir bremsen? Wird gespeichert und auf der Übersicht gezeigt. */
export function CheckUpTab({ api }: { api: Api }) {
  const [life, setLife] = useState<number | null>(null);
  const [fun, setFun] = useState<number | null>(null);
  const [view, setView] = useState<CheckUpView | null>(null);
  const [abos, setAbos] = useState<{ id: string; name: string }[]>([]);
  const { busy, error, run } = useAsync();
  const captureRef = useRef<HTMLDivElement>(null);

  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    void run(async () => {
      const overview = await api.overview();
      const saved = overview.check_up;
      setAbos(overview.abos);
      setView(saved);
      // Zuletzt eingetragene Restbeträge vorbelegen
      if (saved) {
        setLife(saved.lines[0].rest);
        setFun(saved.lines[1].rest);
        setFormKey((k) => k + 1);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  return (
    <>
      <PageHead title="Check Up" />
      <div className="grid2" key={formKey}>
        <AmountInput label="LIFE Rest" negative value={life} onChange={setLife} />
        <AmountInput label="FUN Rest" negative value={fun} onChange={setFun} />
      </div>
      <div className="actions start">
        <button
          type="button"
          className="btn primary"
          disabled={busy || life === null || fun === null}
          onClick={() => void run(async () => setView(await api.checkUp(life ?? 0, fun ?? 0)))}
        >
          Auswerten
        </button>
        {view && <span className="mono muted small">Stand {new Date(view.date).toLocaleDateString("de-DE")}</span>}
        {error && <span className="error small">{error}</span>}
      </div>

      {view && (
        <>
          <div ref={captureRef} className="capture">
          <div className="checkup-title">
            Check Up {monthLabel(view.month).split(" ")[0]}{" "}
            <span className="mono muted small nowrap">· noch {view.days_left} Tage</span>
          </div>
          {(() => {
            const v = midMonthVerdict(view);
            return (
              <Banner icon={v.warn ? "bi-exclamation-triangle" : "bi-check-circle"} warn={v.warn}>
                {v.text}
              </Banner>
            );
          })()}
          <RestTiles
            monthShare={view.month_share_left}
            // Total groß oben, LIFE und FUN darunter
            lines={[view.lines[2], view.lines[0], view.lines[1]].map((l) => ({ name: l.name, rest: l.rest, budget: l.budget, perDay: l.per_day, ok: l.on_track }))}
          />
          <AboBanners abos={abos} />
          </div>
          <div className="actions">
            <ShareImageButton target={captureRef} filename={`checkup-${view.date}.png`} version={JSON.stringify([view, abos])} />
          </div>
        </>
      )}
    </>
  );
}
