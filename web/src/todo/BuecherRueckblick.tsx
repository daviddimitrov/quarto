import { useState } from "react";

import { yearReview } from "./buecher";
import type { Book } from "./types";

function Cover({ src }: { src?: string | null }) {
  return src ? (
    <img className="book-cover" src={src} alt="" loading="lazy" />
  ) : (
    <div className="book-cover empty">
      <i className="bi bi-book" />
    </div>
  );
}

/** Jahresrückblick als Story: Jahr wählen, dann durchtippen (gelesen, abgebrochen, Highlights). */
export function BuecherRueckblick({ books }: { books: Book[] }) {
  const years = yearReview(books);
  const [year, setYear] = useState<number | null>(null);
  const [slide, setSlide] = useState(0);
  if (!years.length) return null;
  const y = years.find((x) => x.year === year) ?? years[0];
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
    <section className="br">
      <div className="section-head static">
        <span>Jahresrückblick</span>
        <span className="rule" />
      </div>
      <div className="br-years">
        {years.map((x) => (
          <button
            key={x.year}
            type="button"
            className={`chip-btn${x.year === y.year ? " active" : ""}`}
            onClick={() => {
              setYear(x.year);
              setSlide(0);
            }}
          >
            {x.year}
          </button>
        ))}
      </div>
      <button type="button" className="br-story" aria-label="Weiter" onClick={() => setSlide((slide + 1) % slides.length)}>
        <div className="br-bars">
          {slides.map((_, i) => (
            <span key={i} className={i <= slide ? "on" : ""} />
          ))}
        </div>
        {slides[slide]}
      </button>
    </section>
  );
}
