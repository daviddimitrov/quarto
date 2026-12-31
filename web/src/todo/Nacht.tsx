import { useEffect, useState, type CSSProperties } from "react";

import { dauerText } from "./logic";
import "./nacht.css";

/** Je Bereich eine Farbe: To-Do, Freizeit, Einkauf, Kinder, Finanzen */
const FARBEN = ["#7B8CFF", "#3FE0D0", "#FFB84D", "#FF7F6B", "#FF5FB4"];

/** Fest gestreut, damit der Himmel bei jedem Neuzeichnen gleich bleibt */
const STERNE = Array.from({ length: 80 }, (_, i) => ({ x: 8 + ((i * 7919 + 13 * i * i) % 377), y: 8 + ((i * 1237 + 7 * i * i) % 404) }));

/** Punkt auf einem Ring um den Mond, Winkel in Grad */
const punktAuf = (r: number, winkel: number) => ({ x: 190 + r * Math.cos((winkel * Math.PI) / 180), y: 190 + r * Math.sin((winkel * Math.PI) / 180) });

/** Schweif hinter dem Punkt: 16 kurze Bögen, nach hinten dünner und blasser */
const Schweif = ({ r, winkel, seite }: { r: number; winkel: number; seite: 1 | -1 }) => (
  <g className="nacht-schweif">
    {Array.from({ length: 16 }, (_, k) => {
      const von = punktAuf(r, winkel + seite * k * 5);
      const bis = punktAuf(r, winkel + seite * (k + 1) * 5.2);
      return <path key={k} d={`M${von.x} ${von.y}A${r} ${r} 0 0 ${seite > 0 ? 1 : 0} ${bis.x} ${bis.y}`} fill="none" stroke="currentColor" strokeWidth={5.5 - k * 0.28} opacity={0.85 * (1 - k / 16)} />;
    })}
  </g>
);

/** Die ganze App von 2 bis 5 Uhr: nur Mond und Gruß. Ein Tipp schickt eine Lichtwelle durch die Ringe. */
export const Nacht = ({ rest }: { rest: number }) => {
  // Startet die App nachts, kommt der Mini-Scroll aus main.tsx oft vor diesem Bild: noch einmal, sonst bleibt unten ein Streifen
  useEffect(() => void window.dispatchEvent(new Event("pageshow")), []);
  const [welle, setWelle] = useState(false);
  return (
    <main className={`nacht${welle ? " welle" : ""}`} onClick={() => setWelle(true)}>
      <svg className="nacht-sterne" aria-hidden="true">
        {/* Zwei Hälften, damit bei der Welle nur jeder zweite Stern funkelt */}
        {[0, 1].map((haelfte) => (
          <g key={haelfte}>
            <pattern id={`nacht-kachel-${haelfte}`} width="393" height="420" patternUnits="userSpaceOnUse">
              {STERNE.map(({ x, y }, i) => {
                const gross = i % 9 === 0;
                return i % 2 === haelfte && <circle key={i} fill={FARBEN[i % 5]} cx={x} cy={y} r={gross ? 2.5 : 0.6 + (i % 4) * 0.36} opacity={gross ? 1 : 0.4 + (i % 4) * 0.17} />;
              })}
            </pattern>
            <rect className={haelfte ? "nacht-funkeln" : undefined} width="100%" height="100%" fill={`url(#nacht-kachel-${haelfte})`} />
          </g>
        ))}
      </svg>
      <svg className="nacht-mond" viewBox="0 0 380 380" aria-hidden="true">
        <linearGradient id="nacht-licht" x1=".1" x2=".7" y2="1">
          <stop stopColor="#3FE0D0" />
          <stop offset=".25" stopColor="#7B8CFF" />
          <stop offset=".52" stopColor="#FF5FB4" />
          <stop offset=".76" stopColor="#FF7F6B" />
          <stop offset="1" stopColor="#FFD36B" />
        </linearGradient>
        <linearGradient id="nacht-band">
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".95" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="nacht-sichel">
          <circle cx="190" cy="190" r="78" fill="#fff" />
          <circle cx="229" cy="168" r="69" />
        </mask>
        {FARBEN.map((farbe, i) => {
          const r = 112 + i * 17;
          const winkel = i * 67 - 60;
          const { x, y } = punktAuf(r, winkel);
          const links = i % 2 === 1;
          return (
            <g key={farbe} color={farbe} style={{ "--nach": `${380 + i * 170}ms` } as CSSProperties}>
              <circle className="nacht-linie" cx="190" cy="190" r={r} fill="none" stroke="currentColor" strokeWidth="1.3" opacity={0.62 - i * 0.07} />
              {/* Der äußerste Ring wird zuletzt fertig, dann ist der nächste Tipp frei */}
              <g className={`nacht-ring${links ? " links" : ""}`} onAnimationEnd={i === FARBEN.length - 1 ? () => setWelle(false) : undefined}>
                <Schweif r={r} winkel={winkel} seite={links ? 1 : -1} />
                {[11, 8, 5.5].map((punkt) => (
                  <circle key={punkt} cx={x} cy={y} r={punkt} fill="currentColor" opacity={punkt > 6 ? 0.2 : 1} />
                ))}
              </g>
            </g>
          );
        })}
        {/* Schein als SVG-Filter: Safari kennt CSS-Filter innerhalb eines SVG nicht */}
        <filter id="nacht-schein" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
        <circle className="nacht-welle" cx="190" cy="190" r="78" fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <g className="nacht-puls">
          <g filter="url(#nacht-schein)" opacity=".8">
            <circle cx="190" cy="190" r="78" fill="#FF5FB4" mask="url(#nacht-sichel)" />
          </g>
          <g mask="url(#nacht-sichel)">
            <circle cx="190" cy="190" r="78" fill="url(#nacht-licht)" />
            <g transform="rotate(25 190 190)">
              <rect className="nacht-band" x="70" y="90" width="70" height="200" fill="url(#nacht-band)" />
            </g>
          </g>
        </g>
      </svg>
      <h1>Gute Nacht</h1>
      <p>Weiter geht's in {dauerText(rest)}</p>
      <div className="nacht-marke">
        <img src="/splash/mark.png?v=4" alt="" width="28" height="28" />
        Quarto
      </div>
    </main>
  );
};
