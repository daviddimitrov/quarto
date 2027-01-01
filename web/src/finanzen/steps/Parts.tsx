import { useEffect, type ReactNode } from "react";

import { accountLabel, type Goal } from "../api";
import { feiern } from "../../erfolg";
import { eur, percent, signed } from "../format";
import { Banner, Dot } from "../ui";
import { neuVolle } from "../ziele";

/** Kompakte Kachel: Überschrift, großer Wert, kleine Zeile darunter. */
export function Tile(props: { label: string; value: ReactNode; sub?: ReactNode; tone?: "pos" | "neg"; dot?: boolean; children?: ReactNode }) {
  return (
    <div className="tile">
      <div className="tile-label">
        <span>{props.label}</span>
        {props.dot !== undefined && <Dot ok={props.dot} />}
      </div>
      <div className={`tile-value ${props.tone ?? ""}`}>{props.value}</div>
      {props.sub && <div className="tile-sub">{props.sub}</div>}
      {props.children}
    </div>
  );
}

export interface RestLine {
  name: string;
  rest: number;
  budget: number;
  perDay?: number;
  ok: boolean;
}

/** LIFE / FUN / Total als Kacheln. Zahl grün = im Plan, sonst Warnfarbe. */
/** monthShare (Anteil Monat übrig): Balken zeigt verbraucht gegen vergangene Monatstage. */
/** bigLast: die letzte Kachel groß über die ganze Breite statt der ersten. */
export function RestTiles({ lines, monthShare, bigLast }: { lines: RestLine[]; monthShare?: number; bigLast?: boolean }) {
  return (
    <div className={bigLast ? "tiles big-last" : "tiles"}>
      {lines.map((l) => {
        const share = l.budget ? l.rest / l.budget : 0;
        return (
          <Tile
            key={l.name}
            label={l.name}
            value={eur(l.rest, true)}
            tone={l.ok ? "pos" : "neg"}
            sub={
              <>
                {percent(share)} {monthShare !== undefined && "übrig "}von {eur(l.budget, true)}
                {l.perDay !== undefined && <div>{eur(l.perDay, true)} / Tag</div>}
              </>
            }
          >
            {monthShare !== undefined && <PaceBar spent={1 - share} elapsed={1 - monthShare} />}
          </Tile>
        );
      })}
    </div>
  );
}

/** Verbrauchtes Budget gegen vergangenen Monat: Füllung rechts vom Heute-Strich = zu schnell. */
function PaceBar({ spent, elapsed }: { spent: number; elapsed: number }) {
  const ahead = spent > elapsed;
  const clamp = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%`;
  return (
    <div className={`pace ${ahead ? "neg" : "pos"}`}>
      <div className="pace-bar">
        <div className="pace-fill" style={{ width: clamp(spent) }} />
        <div className="pace-today" style={{ left: clamp(elapsed) }} />
      </div>
      <div className="pace-text">
        <span>{percent(spent)} verbraucht</span>
        <span>Monat {percent(elapsed)} um</span>
      </div>
    </div>
  );
}

/** Deltas je Konto. Ein neu eröffnetes Konto zählt mit seinem ganzen Stand als Δ. */
export function DeltaList({ deltas, balances = {} }: { deltas: Record<string, number>; balances?: Record<string, number> }) {
  // Giro schwankt zu stark und irritiert im Check Up, deshalb nicht dabei.
  const accounts = ["etf", "hohe_kante", "urlaub", "quatschgeld", "elternzeit", "rosa"].filter(
    (a) => deltas[a] !== undefined || balances[a] !== undefined,
  );
  return (
    <div className="deltas">
      {accounts.map((a) => {
        const value = deltas[a] ?? balances[a];
        return (
          <div key={a} className="delta-row">
            <span>{accountLabel(a)}</span>
            <span className={`mono ${value < 0 ? "neg" : "pos"}`}>{signed(value)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Sparziele als Ringe, mittig: Prozent in der Mitte, darunter Name und Restbetrag. */
export function GoalRings({ goals }: { goals: Goal[] }) {
  useEffect(() => {
    const neu = neuVolle(goals);
    if (neu.length) feiern("ring", neu.map((g) => g.name).join(", "), neu.length > 1 ? "Ziele erreicht" : "Ziel erreicht");
  }, [goals]);
  const R = 26;
  const C = 2 * Math.PI * R;
  // Jede Reihe ist voll: drei je Reihe, der Rest zu zweit (4 = 2+2, 5 = 3+2, 7 = 3+2+2)
  const wide = [0, 4, 2][goals.length % 3];
  return (
    <div className="goals">
      {goals.map((g, i) => {
        const share = Math.max(0, Math.min(1, g.soll ? g.haben / g.soll : 1));
        return (
          <div key={i} className={`goal${g.missing > 0 ? "" : " full"}${i >= goals.length - wide ? " wide" : ""}`}>
            <svg viewBox="0 0 64 64" className="goal-ring" role="img" aria-label={`${g.name}: ${Math.round(share * 100)} %`}>
              <circle cx="32" cy="32" r={R} className="ring-track" />
              <circle cx="32" cy="32" r={R} className="ring-fill" strokeDasharray={C} strokeDashoffset={C * (1 - share)} />
              <text x="32" y="36" textAnchor="middle">
                {Math.round(share * 100)}%
              </text>
            </svg>
            <div className="goal-name">{g.name}</div>
            <div className="goal-sub mono">
              {g.missing > 0 ? `noch ${eur(g.missing, true)}` : "voll"}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Bullets({ items }: { items: (string | false | null | undefined)[] }) {
  return (
    <ul className="bullets">
      {items.filter(Boolean).map((t) => (
        <li key={t as string}>{t}</li>
      ))}
    </ul>
  );
}


/** Ein Hinweis in der Bereichsfarbe je laufendem Abo, nur mit Namen. */
export function AboBanners({ abos }: { abos: { id: string; name: string }[] }) {
  if (abos.length === 0) return null;
  return (
    <div className="abo-banners">
      {[...abos]
        .sort((a, b) => a.name.localeCompare(b.name, "de"))
        .map((a) => (
          <Banner key={a.id} icon="bi-play-circle" warn>
            {a.name}
          </Banner>
        ))}
    </div>
  );
}
