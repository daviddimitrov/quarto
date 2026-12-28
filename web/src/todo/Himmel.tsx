import type { ReactNode } from "react";

const L = [["sonne", "Sonnig"], ["heiter", "Leicht bewölkt"], ["wolken", "Bewölkt"], ["nebel", "Neblig"], ["regen", "Regen"], ["schnee", "Schnee"], ["gewitter", "Gewitter"]];
export const ARTEN = L;
const r = (i: number, m: number) => (i * 7919 + 13 * i * i) % m;
// Wolke, 100 breit, Unterkante y=0
const W = "M16 0a15 15 0 0 1 1-30a22 22 0 0 1 41-12a18 18 0 0 1 24 13a14.5 14.5 0 0 1 2 29z";

function Wolke({ x, y, s = 1, neon, o = 1, dunkel }: { x: number; y: number; s?: number; neon: boolean; o?: number; dunkel?: boolean }) {
  return neon ? (
    <path d={W} transform={`translate(${x} ${y}) scale(${s})`} fill="#140826" fillOpacity=".75" stroke="url(#h-neon)" strokeWidth={2 / s} strokeLinejoin="round" opacity={o} filter="url(#h-glow)" />
  ) : (
    <path d={W} transform={`translate(${x} ${y}) scale(${s})`} fill={dunkel ? "url(#h-dunkel)" : "url(#h-wolke)"} opacity={o} filter="url(#h-weich)" />
  );
}
const tropfen = (n: number, neon: boolean): ReactNode =>
  Array.from({ length: n }, (_, i) => {
    const x = r(i, 410), y = r(i + 5, 150) + 34, l = neon ? 12 : 9 + (i % 4) * 5;
    return <line key={i} x1={x} y1={y} x2={x - l * 0.25} y2={y + l} stroke={neon ? "#6FB7FF" : "#BFD6FF"} strokeWidth={neon ? 2 : 0.9 + (i % 3) * 0.5} strokeLinecap="round" opacity={neon ? 0.75 : 0.18 + (i % 4) * 0.12} />;
  });
function Flocke({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} stroke="#CFE4FF" strokeWidth={1.7 / s} strokeLinecap="round" filter="url(#h-glow)">
      {[0, 60, 120].map((a) => (
        <path key={a} transform={`rotate(${a})`} d="M0-10V10M-3-8L0-5L3-8M-3 8L0 5L3 8" fill="none" />
      ))}
    </g>
  );
}

export function Himmel({ v }: { v: string }) {
  const [stil, art] = v.split("-");
  const n = stil === "A";
  let bild: ReactNode = null;
  if (art === "sonne" || art === "heiter")
    bild = n ? (
      <g filter="url(#h-glow)" stroke="url(#h-sonne)" strokeWidth="2.4" strokeLinecap="round" fill="none">
        <circle cx="350" cy="132" r="21" fill="#FFA84D" fillOpacity=".14" />
        {Array.from({ length: 12 }, (_, i) => <path key={i} transform={`rotate(${i * 30} 350 132)`} stroke="#FFC46B" d={`M350 104v-${i % 2 ? 5 : 9}`} />)}
      </g>
    ) : (
      <>
        <circle cx="356" cy="146" r="170" fill="url(#h-schein)" />
        <circle cx="356" cy="146" r="38" fill="url(#h-sonne)" />
      </>
    );
  if (art === "heiter") bild = <>{bild}<Wolke neon={n} x={n ? 314 : 312} y={n ? 162 : 172} s={n ? 0.6 : 0.8} /><Wolke neon={n} x={14} y={62} s={n ? 0.55 : 0.7} o={0.8} /></>;
  if (art === "wolken")
    bild = <><Wolke neon={n} x={-34} y={72} s={1.05} o={0.85} /><Wolke neon={n} x={4} y={158} s={0.8} /><Wolke neon={n} x={314} y={152} s={1.05} />{!n && <Wolke neon={n} x={232} y={46} s={1.1} o={0.6} />}{n && <Wolke neon={n} x={252} y={34} s={0.5} o={0.7} />}</>;
  if (art === "nebel")
    bild = n ? (
      <g stroke="url(#h-neon)" strokeWidth="2.4" strokeLinecap="round" fill="none" filter="url(#h-glow)">
        {[[18, 92, 40], [0, 110, 74], [24, 128, 34], [6, 146, 80], [330, 92, 46], [306, 110, 90], [342, 128, 34], [300, 146, 66], [374, 146, 14], [30, 34, 44], [262, 30, 52]].map(([x, y, w], i) => <path key={i} d={`M${x} ${y}q${w / 4}-6 ${w / 2} 0t${w / 2} 0`} opacity={0.55 + (i % 3) * 0.2} />)}
      </g>
    ) : (
      <g filter="url(#h-nebel)" fill="#C9B8F0">
        {[[60, 60, 150, 9, 0.22], [330, 84, 150, 11, 0.26], [90, 112, 190, 12, 0.28], [300, 136, 190, 14, 0.42], [80, 160, 200, 16, 0.5], [330, 176, 180, 16, 0.5]].map(([x, y, a, b, o], i) => <ellipse key={i} cx={x} cy={y} rx={a} ry={b} opacity={o} />)}
      </g>
    );
  if (art === "regen")
    bild = <>{n ? tropfen(26, true) : <>{tropfen(110, false)}</>}<Wolke neon={n} dunkel x={-26} y={52} s={n ? 0.95 : 1.3} /><Wolke neon={n} dunkel x={n ? 262 : 230} y={n ? 34 : 34} s={n ? 0.7 : 1.3} o={0.9} /></>;
  if (art === "schnee")
    bild = n ? (
      <>{[[28, 40, 1], [74, 92, 0.6], [30, 134, 1.1], [92, 28, 0.5], [300, 30, 0.8], [352, 88, 1.15], [318, 132, 0.7], [382, 140, 0.6], [270, 22, 0.45], [6, 84, 0.5], [64, 156, 0.5]].map(([x, y, s], i) => <Flocke key={i} x={x} y={y} s={s} />)}</>
    ) : (
      <>{Array.from({ length: 95 }, (_, i) => <circle key={i} cx={r(i, 397)} cy={r(i + 3, 186)} r={0.9 + (i % 5) * 0.6} fill="#fff" opacity={0.3 + (i % 4) * 0.18} filter={i % 5 === 4 ? "url(#h-hauch)" : undefined} />)}</>
    );
  if (art === "gewitter") {
    const blitz = "M0 0L-20 38H-5L-17 74L20 28H4L16 0Z";
    bild = n ? (
      <>{tropfen(12, true)}<path d={blitz} transform="translate(350 78)" fill="#FFD36B" fillOpacity=".2" stroke="url(#h-sonne)" strokeWidth="2.4" strokeLinejoin="round" filter="url(#h-glow)" /><Wolke neon x={296} y={86} s={0.95} /><Wolke neon x={-22} y={60} s={0.85} /></>
    ) : (
      <><circle cx="346" cy="80" r="150" fill="url(#h-flash)" />{tropfen(80, false)}<path d="M350 50L338 84L350 88L330 122L340 126L322 172M338 84L318 104M330 122L352 144" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" filter="url(#h-glow)" /><Wolke neon={false} dunkel x={270} y={58} s={1.35} /><Wolke neon={false} dunkel x={-36} y={56} s={1.4} /></>
    );
  }
  return (
    <svg className="mp-himmel" viewBox="0 0 393 200" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <linearGradient id="h-neon" x2="1"><stop stopColor="#5B8CFF" /><stop offset=".55" stopColor="#B37BFF" /><stop offset="1" stopColor="#EC4FA8" /></linearGradient>
        <linearGradient id="h-sonne" x2="0" y2="1"><stop stopColor="#FFE08A" /><stop offset=".55" stopColor="#FFA84D" /><stop offset="1" stopColor="#EC4FA8" /></linearGradient>
        <radialGradient id="h-schein"><stop stopColor="#FFA84D" stopOpacity=".75" /><stop offset=".45" stopColor="#EC4FA8" stopOpacity=".28" /><stop offset="1" stopColor="#EC4FA8" stopOpacity="0" /></radialGradient>
        <radialGradient id="h-flash"><stop stopColor="#CFC2FF" stopOpacity=".7" /><stop offset=".5" stopColor="#7B6CF6" stopOpacity=".3" /><stop offset="1" stopColor="#7B6CF6" stopOpacity="0" /></radialGradient>
        <linearGradient id="h-wolke" x2="0" y2="1"><stop stopColor="#CBBBFF" /><stop offset="1" stopColor="#7A4A9E" stopOpacity=".85" /></linearGradient>
        <linearGradient id="h-dunkel" x2="0" y2="1"><stop stopColor="#6F62B8" /><stop offset="1" stopColor="#33205F" stopOpacity=".85" /></linearGradient>
        <filter id="h-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        <filter id="h-weich" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" /></filter>
        <filter id="h-nebel" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="9" /></filter>
        <filter id="h-hauch"><feGaussianBlur stdDeviation="1" /></filter>
      </defs>
      {bild}
    </svg>
  );
}
const ICON: Record<string, string> = { sonne: "bi-sun", heiter: "bi-cloud-sun", wolken: "bi-clouds", nebel: "bi-cloud-fog2", regen: "bi-cloud-rain", schnee: "bi-cloud-snow", gewitter: "bi-cloud-lightning-rain" };
export function Teile({ v }: { v: string }) {
  const art = v.split("-")[1];
  const t = { sonne: [18, 27, 23], heiter: [12, 19, 15], wolken: [7, 11, 9], nebel: [3, 7, 4], regen: [4, 8, 6], schnee: [-3, 0, -2], gewitter: [17, 26, 19] }[art] ?? [0, 0, 0];
  const nass = ["regen", "schnee", "gewitter"].includes(art);
  return (
    <div className="mp-teile">
      {["Morgens", "Mittags", "Abends"].map((n, i) => (
        <div key={n}>
          <small>{n}</small>
          <i className={`bi ${nass && i === 0 ? "bi-clouds" : ICON[art]}`} />
          <b>{t[i]}°</b>
          <span><i className="bi bi-droplet" />{nass ? [20, 70, 85][i] : [0, 5, 10][i]} %</span>
        </div>
      ))}
    </div>
  );
}
