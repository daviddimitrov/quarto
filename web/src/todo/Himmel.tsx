import type { CSSProperties, ReactNode } from "react";

import type { Art } from "./wetter";
import "./himmel.css";

/** Fest gestreut statt zufällig, damit der Himmel bei jedem Neuzeichnen gleich bleibt */
const streu = (i: number, m: number) => (i * 7919 + 13 * i * i) % m;

/** 100 breit, Unterkante bei y = 0 */
const WOLKE = "M16 0a15 15 0 0 1 1-30a22 22 0 0 1 41-12a18 18 0 0 1 24 13a14.5 14.5 0 0 1 2 29z";

const Verlauf = ({ id, oben, unten }: { id: string; oben: string; unten: string }) => (
  <linearGradient id={id} x2="0" y2="1">
    <stop stopColor={oben} />
    <stop offset="1" stopColor={unten} stopOpacity=".85" />
  </linearGradient>
);

/** Eigene Ebene je Teil: So bewegt der Browser fertige Bilder, statt jedes Mal neu zu zeichnen. `rechts` hängt am rechten Rand. */
function Ebene({ name = "", rechts, style, children }: { name?: string; rechts?: boolean; style?: CSSProperties; children: ReactNode }) {
  return (
    <svg className={`hi ${name}${rechts ? " rechts" : ""}`} style={style} viewBox="0 0 393 200">
      {children}
    </svg>
  );
}

function Wolke({ x, y, s, rechts, dunkel, o = 1 }: { x: number; y: number; s: number; rechts?: boolean; dunkel?: boolean; o?: number }) {
  return (
    <Ebene name="hi-wolke" rechts={rechts} style={{ opacity: o }}>
      <path d={WOLKE} transform={`translate(${x} ${y}) scale(${s})`} fill={dunkel ? "url(#hi-dunkel)" : "url(#hi-hell)"} />
    </Ebene>
  );
}

const Sonne = () => (
  <>
    <span className="hi hi-schein rechts" />
    <Ebene rechts>
      <linearGradient id="hi-sonne" x2="0" y2="1">
        <stop stopColor="#FFE08A" />
        <stop offset=".55" stopColor="#FFA84D" />
        <stop offset="1" stopColor="#EC4FA8" />
      </linearGradient>
      <circle cx="356" cy="146" r="38" fill="url(#hi-sonne)" />
    </Ebene>
  </>
);

/** Kachel aus Tropfen oder Flocken über die ganze Breite. Die Animation verschiebt sie um genau eine Kachel. */
const Fall = ({ name, schraeg, children }: { name: string; schraeg?: boolean; children: ReactNode }) => (
  <svg className={`hi hi-fall ${name}`}>
    <pattern id="hi-kachel" width="393" height="200" patternUnits="userSpaceOnUse" patternTransform={schraeg ? "matrix(1 0 -.25 1 0 0)" : undefined}>
      {children}
    </pattern>
    <rect width="100%" height="100%" fill="url(#hi-kachel)" />
  </svg>
);

const Regen = ({ n }: { n: number }) => (
  <Fall name="hi-regen" schraeg>
    {Array.from({ length: n }, (_, i) => {
      const y = streu(i + 5, 175);
      return <path key={i} d={`M${2 + streu(i, 389)} ${y + 1}v${9 + (i % 4) * 5}`} stroke="#BFD6FF" strokeWidth={0.9 + (i % 3) * 0.5} strokeLinecap="round" opacity={0.18 + (i % 4) * 0.12} />;
    })}
  </Fall>
);

const BILD: Record<Art, ReactNode> = {
  sonne: <Sonne />,
  heiter: (
    <>
      <Sonne />
      <Wolke rechts x={312} y={172} s={0.8} />
      <Wolke x={14} y={62} s={0.7} o={0.8} />
    </>
  ),
  wolken: (
    <>
      <Wolke x={-34} y={72} s={1.05} o={0.85} />
      <Wolke x={4} y={158} s={0.8} />
      <Wolke rechts x={314} y={152} s={1.05} />
      <Wolke rechts x={232} y={46} s={1.1} o={0.6} />
    </>
  ),
  nebel: (
    <>
      <span className="hi hi-nebel" />
      <span className="hi hi-nebel zurueck" />
    </>
  ),
  regen: (
    <>
      <Regen n={110} />
      <Wolke dunkel x={-26} y={52} s={1.3} />
      <Wolke dunkel rechts x={230} y={34} s={1.3} o={0.9} />
    </>
  ),
  schnee: (
    <Fall name="hi-schnee">
      {Array.from({ length: 95 }, (_, i) => (
        <circle key={i} cx={4 + streu(i, 385)} cy={4 + streu(i + 3, 192)} r={0.9 + (i % 5) * 0.6} fill="#fff" opacity={0.3 + (i % 4) * 0.18} />
      ))}
    </Fall>
  ),
  gewitter: (
    <>
      <span className="hi hi-blitzlicht rechts" />
      <Regen n={80} />
      <Ebene name="hi-blitz" rechts>
        <path d="M350 50L338 84L350 88L330 122L340 126L322 172M338 84L318 104M330 122L352 144" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      </Ebene>
      <Wolke dunkel rechts x={270} y={58} s={1.35} />
      <Wolke dunkel x={-36} y={56} s={1.4} />
    </>
  ),
};

/** Das Wetter von morgen im Himmel über „Morgen planen“, reine Zierde: Die Angaben stehen unten bei den Tageszeiten. */
export const Himmel = ({ art }: { art: Art }) => (
  <div className="mp-himmel" aria-hidden="true">
    <svg width="0" height="0">
      <Verlauf id="hi-hell" oben="#CBBBFF" unten="#7A4A9E" />
      <Verlauf id="hi-dunkel" oben="#6F62B8" unten="#33205F" />
    </svg>
    {BILD[art]}
  </div>
);
