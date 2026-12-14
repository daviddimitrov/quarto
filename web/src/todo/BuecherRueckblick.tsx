import { useState } from "react";

import type { BookYear } from "./buecher";
import type { Book } from "./types";

const FAN_MAX = 6;

function Cover({ src }: { src?: string | null }) {
  return src ? (
    <img className="book-cover" src={src} alt="" loading="lazy" />
  ) : (
    <div className="book-cover empty">
      <i className="bi bi-book" />
    </div>
  );
}

/** Kleine Cover als Fächer, darunter die Titel. */
function Fan({ books }: { books: Book[] }) {
  return (
    <>
      <div className="br-s-hl">
        {books.slice(0, FAN_MAX).map((b) => (
          <Cover key={b.id} src={b.cover} />
        ))}
        {books.length > FAN_MAX && <span className="br-s-more">+{books.length - FAN_MAX}</span>}
      </div>
      <div className="br-s-titles">{books.map((b) => b.title).join(" · ")}</div>
    </>
  );
}

function Icon({ rating }: { rating: number }) {
  if (rating === 0) return <i className="bi bi-heartbreak-fill br-s-icon broken" />;
  return (
    <span className="br-s-icon">
      {[1, 2, 3].map((n) => (
        <i key={n} className={`bi ${n <= rating ? "bi-heart-fill" : "bi-heart"}`} />
      ))}
    </span>
  );
}

const STEPS: { rating: number; one: string; many: string }[] = [
  { rating: 0, one: "Buch abgebrochen", many: "Bücher abgebrochen" },
  { rating: 1, one: "Buch mit einem Herz", many: "Bücher mit einem Herz" },
  { rating: 2, one: "Buch mit zwei Herzen", many: "Bücher mit zwei Herzen" },
  { rating: 3, one: "Highlight mit drei Herzen", many: "Highlights mit drei Herzen" },
];

/** Jahresrückblick als Story über der Seite: je Seite 15 s oder Antippen, nach der letzten schließt sie. */
export function BuecherRueckblick({ y, onClose }: { y: BookYear; onClose: () => void }) {
  const [slide, setSlide] = useState(0);
  const slides = [
    <>
      <div className="br-s-eyebrow">Dein Lesejahr {y.year}</div>
      <div className="br-s-num">{y.read}</div>
      <div className="br-s-label">{y.read === 1 ? "Buch gelesen" : "Bücher gelesen"}</div>
    </>,
    ...STEPS.map((s) => {
      const books = y.books.filter((b) => b.rating === s.rating);
      return (
        <>
          <Icon rating={s.rating} />
          <div className="br-s-num">{books.length}</div>
          <div className="br-s-label">{books.length === 1 ? s.one : s.many}</div>
          <Fan books={books} />
        </>
      );
    }),
  ];
  const next = () => (slide + 1 < slides.length ? setSlide(slide + 1) : onClose());
  return (
    <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <button type="button" className="br-story" aria-label={`Jahresrückblick ${y.year}, weiter`} onClick={next}>
        <div className="br-bars">
          {slides.map((_, i) => (
            <span key={i} className={i < slide ? "on" : ""}>
              {i === slide && <span key={slide} className="br-bar-run" onAnimationEnd={next} />}
            </span>
          ))}
        </div>
        {slides[slide]}
      </button>
    </div>
  );
}
