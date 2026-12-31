import { useEffect } from "react";

import { dauerText } from "./logic";
import "./nacht.css";

/** Je Bereich eine Farbe: To-Do, Freizeit, Einkauf, Kinder, Finanzen */
const FARBEN = ["#7B8CFF", "#3FE0D0", "#FFB84D", "#FF7F6B", "#FF5FB4"];

/** Fest gestreut, damit der Himmel bei jedem Neuzeichnen gleich bleibt */
const STERNE = Array.from({ length: 80 }, (_, i) => ({ x: 8 + ((i * 7919 + 13 * i * i) % 377), y: 8 + ((i * 1237 + 7 * i * i) % 404) }));

/** Die ganze App von 2 bis 5 Uhr: nur Mond und Gruß. */
export const Nacht = ({ rest }: { rest: number }) => {
  // Startet die App nachts, kommt der Mini-Scroll aus main.tsx oft vor diesem Bild: noch einmal, sonst bleibt unten ein Streifen
  useEffect(() => void window.dispatchEvent(new Event("pageshow")), []);
  return (
    <main className="nacht">
      <svg className="nacht-sterne" aria-hidden="true">
        <pattern id="nacht-kachel" width="393" height="420" patternUnits="userSpaceOnUse">
          {STERNE.map(({ x, y }, i) => {
            const gross = i % 9 === 0;
            return <circle key={i} fill={FARBEN[i % 5]} cx={x} cy={y} r={gross ? 2.5 : 0.6 + (i % 4) * 0.36} opacity={gross ? 1 : 0.4 + (i % 4) * 0.17} />;
          })}
        </pattern>
        <rect width="100%" height="100%" fill="url(#nacht-kachel)" />
      </svg>
      <svg className="nacht-mond" viewBox="0 0 380 380" aria-hidden="true">
        <linearGradient id="nacht-licht" x1=".1" x2=".7" y2="1">
          <stop stopColor="#3FE0D0" />
          <stop offset=".25" stopColor="#7B8CFF" />
          <stop offset=".52" stopColor="#FF5FB4" />
          <stop offset=".76" stopColor="#FF7F6B" />
          <stop offset="1" stopColor="#FFD36B" />
        </linearGradient>
        <mask id="nacht-sichel">
          <circle cx="190" cy="190" r="78" fill="#fff" />
          <circle cx="229" cy="168" r="69" />
        </mask>
        {FARBEN.map((farbe, i) => {
          const r = 112 + i * 17;
          const winkel = ((i * 67 - 60) * Math.PI) / 180;
          return (
            <g key={farbe} color={farbe}>
              <circle cx="190" cy="190" r={r} fill="none" stroke="currentColor" strokeWidth="1.3" opacity={0.62 - i * 0.07} />
              {[11, 8, 5.5].map((punkt) => (
                <circle key={punkt} cx={190 + r * Math.cos(winkel)} cy={190 + r * Math.sin(winkel)} r={punkt} fill="currentColor" opacity={punkt > 6 ? 0.2 : 1} />
              ))}
            </g>
          );
        })}
        {/* Schein als SVG-Filter: Safari kennt CSS-Filter innerhalb eines SVG nicht */}
        <filter id="nacht-schein" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
        <g filter="url(#nacht-schein)" opacity=".8">
          <circle cx="190" cy="190" r="78" fill="#FF5FB4" mask="url(#nacht-sichel)" />
        </g>
        <circle cx="190" cy="190" r="78" fill="url(#nacht-licht)" mask="url(#nacht-sichel)" />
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
