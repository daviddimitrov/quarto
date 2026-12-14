import { useState } from "react";

import type { BookYear } from "./buecher";

function Cover({ src }: { src?: string | null }) {
  return src ? (
    <img className="book-cover" src={src} alt="" loading="lazy" />
  ) : (
    <div className="book-cover empty">
      <i className="bi bi-book" />
    </div>
  );
}

/** Jahresrückblick als Story über der Seite: durchtippen (gelesen, abgebrochen, Highlights), danach schließt sie. */
export function BuecherRueckblick({ y, onClose }: { y: BookYear; onClose: () => void }) {
  const [slide, setSlide] = useState(0);
  const slides = [
    <>
      <div className="br-s-eyebrow">Dein Lesejahr {y.year}</div>
      <div className="br-s-num">{y.read}</div>
      <div className="br-s-label">{y.read === 1 ? "Buch gelesen" : "Bücher gelesen"}</div>
    </>,
    <>
      <i className="bi bi-heartbreak-fill br-s-icon" />
      <div className="br-s-num">{y.aborted}</div>
      <div className="br-s-label">{y.aborted === 1 ? "Buch abgebrochen" : "Bücher abgebrochen"}</div>
    </>,
    <>
      <div className="br-s-eyebrow">Deine Highlights</div>
      <div className="br-s-hl">
        {y.highlights.map((b) => (
          <Cover key={b.id} src={b.cover} />
        ))}
      </div>
      <div className="br-s-label br-s-titles">{y.highlights.map((b) => b.title).join(" · ") || "Keine 3-Herzen-Bücher"}</div>
    </>,
  ];
  return (
    <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <button
        type="button"
        className="br-story"
        aria-label={`Jahresrückblick ${y.year}, weiter`}
        onClick={() => (slide + 1 < slides.length ? setSlide(slide + 1) : onClose())}
      >
        <div className="br-bars">
          {slides.map((_, i) => (
            <span key={i} className={i <= slide ? "on" : ""} />
          ))}
        </div>
        {slides[slide]}
      </button>
    </div>
  );
}
