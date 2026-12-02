import { useMemo, useRef, useState } from "react";

import { compact, nearestIndex, niceTicks, SERIES, shortMonth, stack, trend } from "../charts";
import { eur } from "../format";

const W = 360;
const H = 220;
const PAD = { top: 8, right: 4, bottom: 20, left: 32 };

type LineId = "total" | "etf" | "hohe_kante";
const LINES: { id: LineId; label: string; color: string }[] = [
  { id: "total", label: "Gesamt", color: "#00a888" },
  { id: "etf", label: "ETF", color: "#338ced" },
  { id: "hohe_kante", label: "Hohe Kante", color: "#e76624" },
];

export function WealthChart({ rows, from }: { rows: { month: string; balances: Record<string, number> }[]; from: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [showTrend, setShowTrend] = useState(false);
  const svg = useRef<SVGSVGElement>(null);

  // Gesamt über alle Konten; einzeln nur die langfristigen Töpfe (der Rest sind Durchlaufkonten).
  const points = useMemo(
    () =>
      stack(
        rows,
        SERIES.map((x) => x.id),
      )
        .filter((p) => p.month >= from)
        .map((p) => ({ month: p.month, values: { total: p.total, etf: p.values.etf, hohe_kante: p.values.hohe_kante } })),
    [rows, from],
  );
  if (points.length < 2) return <p className="muted">Zu wenig Daten.</p>;

  const ticks = niceTicks(Math.max(...points.map((p) => p.values.total)));
  const top = ticks[ticks.length - 1];
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const xs = points.map((_, i) => PAD.left + (i / (points.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / top) * ih;

  const line = (id: LineId) => `M${points.map((p, i) => `${xs[i]},${y(p.values[id])}`).join("L")}`;
  const totalArea = `${line("total")}L${xs[xs.length - 1]},${y(0)}L${xs[0]},${y(0)}Z`;
  const trendLine = trend(points.map((p) => p.values.total));
  const yearTicks = points
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.month.endsWith("-01"))
    .filter(({ i }) => xs[i] - PAD.left > 12);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    setHover(nearestIndex(((e.clientX - box.left) / box.width) * W, xs));
  };
  const h = hover === null ? null : points[hover];

  return (
    <div className="chart">
      <div className="legend">
        {LINES.map((a) => (
          <span key={a.id}>
            <i style={{ background: a.color }} />
            {a.label}
          </span>
        ))}
        <button type="button" className={`chip-btn ${showTrend ? "active" : ""}`} onClick={() => setShowTrend(!showTrend)}>
          Trend
        </button>
      </div>
      <div className="chart-box">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Gesamtvermögen, ETF und Hohe Kante über die Zeit"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
              <text x={PAD.left - 6} y={y(t) + 3} className="axis" textAnchor="end">
                {compact(t)}
              </text>
            </g>
          ))}
          {yearTicks.map(({ p, i }) => (
            <text key={p.month} x={xs[i]} y={H - 6} className="axis" textAnchor="middle">
              {p.month.slice(0, 4)}
            </text>
          ))}
          <path d={totalArea} fill={LINES[0].color} fillOpacity={0.12} />
          {LINES.map((a) => (
            <path key={a.id} d={line(a.id)} stroke={a.color} strokeWidth={2} fill="none" strokeLinejoin="round" />
          ))}
          {showTrend && trendLine && (
            <line x1={xs[0]} x2={xs[xs.length - 1]} y1={y(trendLine[0])} y2={y(trendLine[1])} className="trend" />
          )}
          {h && hover !== null && (
            <g>
              <line x1={xs[hover]} x2={xs[hover]} y1={PAD.top} y2={PAD.top + ih} className="crosshair" />
              {LINES.map((a) => (
                <circle key={a.id} cx={xs[hover]} cy={y(h.values[a.id])} r={3.5} fill={a.color} className="dot-ring" />
              ))}
            </g>
          )}
        </svg>
        {h && hover !== null && (
          <div className={`tooltip ${hover > points.length / 2 ? "left" : ""}`} style={{ left: `${(xs[hover] / W) * 100}%` }}>
            <div className="tooltip-head">
              <span>{shortMonth(h.month)}</span>
            </div>
            {LINES.map((a) => (
              <div key={a.id} className="tooltip-row">
                <span>
                  <i style={{ background: a.color }} />
                  {a.label}
                </span>
                <span className="mono">{eur(h.values[a.id], true)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
