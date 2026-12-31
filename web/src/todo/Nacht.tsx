import "./nacht.css";

/** Fest gestreut, damit der Himmel bei jedem Neuzeichnen gleich bleibt. Hinter dem Text bleibt er leer. */
const STERNE = Array.from({ length: 107 }, (_, i) => ({ i, x: (i * 7919 + 13 * i * i) % 361, y: (i * 1237 + 7 * i * i) % 420 })).filter(
  ({ x, y }) => x < 70 || x > 290 || y < 244 || y > 328,
);

/** Heute von 2 bis 5 Uhr: nur Mond und Gruß, keine To-dos. */
export const Nacht = () => (
  <div className="nacht-bild">
    <svg viewBox="0 0 361 430" aria-hidden="true">
      <radialGradient id="nacht-schein">
        <stop stopColor="#7B6CF6" stopOpacity=".6" />
        <stop offset="1" stopColor="#7B6CF6" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="nacht-mond" x2=".6" y2="1">
        <stop stopColor="#fff" />
        <stop offset="1" stopColor="#B9A4FF" />
      </linearGradient>
      <mask id="nacht-sichel">
        <circle cx="180" cy="150" r="50" fill="#fff" />
        <circle cx="205" cy="136" r="44" />
      </mask>
      {STERNE.map(({ i, x, y }) => (
        <circle key={i} cx={x} cy={y} r={0.6 + (i % 4) * 0.38} fill={["#fff", "#9DB8FF", "#E3C9FF"][i % 3]} opacity={0.35 + (i % 4) * 0.18} />
      ))}
      <circle cx="180" cy="150" r="135" fill="url(#nacht-schein)" />
      <circle cx="180" cy="150" r="50" fill="url(#nacht-mond)" mask="url(#nacht-sichel)" />
    </svg>
    <h2>Gute Nacht</h2>
    <p>Weiter geht's um 5 Uhr</p>
  </div>
);
