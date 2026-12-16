import { useState, type ReactNode } from "react";

import { extremes, type BookYear } from "./buecher";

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

/** Was im Rückblick vorkommt: Bücher oder Filme und Staffeln. */
export type Entry = { id: string; cover?: string | null; rating?: number | null };

/** Kleine Cover als Fächer. */
function Fan({ books }: { books: Entry[] }) {
  return (
    <div className="br-s-hl">
      {books.slice(0, FAN_MAX).map((b) => (
        <Cover key={b.id} src={b.cover} />
      ))}
      {books.length > FAN_MAX && <span className="br-s-more">+{books.length - FAN_MAX}</span>}
    </div>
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

export type Step = { rating: number; one: string; many: string };

const STEPS: Step[] = [
  { rating: 0, one: "Buch abgebrochen", many: "Bücher abgebrochen" },
  { rating: 1, one: "Buch mit einem Herz", many: "Bücher mit einem Herz" },
  { rating: 2, one: "Buch mit zwei Herzen", many: "Bücher mit zwei Herzen" },
  { rating: 3, one: "Highlight mit drei Herzen", many: "Highlights mit drei Herzen" },
];

/** Jahresrückblick als Story über der Seite: je Seite 9 s oder Antippen, nach der letzten schließt sie. */
export function Rueckblick({ label, intro, entries, steps, extra = [], onClose }: { label: string; intro: ReactNode; entries: Entry[]; steps: Step[]; extra?: ReactNode[]; onClose: () => void }) {
  const [slide, setSlide] = useState(0);
  const slides = [
    intro,
    ...steps.map((s) => {
      const books = entries.filter((b) => b.rating === s.rating);
      return (
        <>
          <Icon rating={s.rating} />
          <div className="br-s-num">{books.length}</div>
          <div className="br-s-label">{books.length === 1 ? s.one : s.many}</div>
          <Fan books={books} />
        </>
      );
    }),
    ...extra,
  ];
  const next = () => (slide + 1 < slides.length ? setSlide(slide + 1) : onClose());
  return (
    <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <button type="button" className="br-story" aria-label={`${label}, weiter`} onClick={next}>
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

/** Seite mit großem Cover (bei Gleichstand mehreren) und der Dauer. */
function Duration({ title, books, text }: { title: string; books: Entry[]; text: string }) {
  return (
    <>
      <div className="br-s-eyebrow">{title}</div>
      <div className="br-s-hl br-s-big">
        {books.slice(0, FAN_MAX).map((b) => (
          <Cover key={b.id} src={b.cover} />
        ))}
      </div>
      <div className="br-s-num br-s-dur">{text}</div>
    </>
  );
}

export function BuecherRueckblick({ y, onClose }: { y: BookYear; onClose: () => void }) {
  const x = extremes(y.books);
  return (
    <Rueckblick
      label={`Jahresrückblick ${y.year}`}
      intro={
        <>
          <div className="br-s-eyebrow">Dein Lesejahr {y.year}</div>
          <div className="br-s-num">{y.read}</div>
          <div className="br-s-label">{y.read === 1 ? "Buch gelesen" : "Bücher gelesen"}</div>
        </>
      }
      entries={y.books}
      steps={STEPS}
      extra={x ? [<Duration key="l" title="Längste Lektüre" books={x.longest} text={x.long} />, <Duration key="s" title="Kürzeste Lektüre" books={x.shortest} text={x.short} />] : []}
      onClose={onClose}
    />
  );
}
