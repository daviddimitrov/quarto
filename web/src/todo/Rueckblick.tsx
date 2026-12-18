import { Fragment, useState, type MouseEvent, type ReactNode } from "react";

const FAN_MAX = 6;

/** Poster oder, wenn keins gefunden wurde, eine Fläche im Bereichsverlauf mit dem Titel. */
function Cover({ src, title, className = "book-cover" }: { src?: string | null; title?: string; className?: string }) {
  return src ? (
    <img className={className} src={src} alt="" loading="lazy" />
  ) : (
    <div className={`${className} empty`}>
      <span>{title}</span>
    </div>
  );
}

/** 1 bis 3 Herzen, 0 = gebrochenes Herz (abgebrochen). */
export function Hearts({ rating, big = false }: { rating: number; big?: boolean }) {
  if (rating === 0)
    return (
      <span className={`hearts broken${big ? " big" : ""}`} aria-label="abgebrochen">
        <i className="bi bi-heartbreak-fill" />
      </span>
    );
  return (
    <span className={`hearts${big ? " big" : ""}`} aria-label={`${rating} von 3 Herzen`}>
      {[1, 2, 3].map((n) => (
        <i key={n} className={`bi ${n <= rating ? "bi-heart-fill" : "bi-heart"}`} />
      ))}
    </span>
  );
}

/** Was im Rückblick vorkommt: Filme und Staffeln. */
export type Entry = { id: string; title?: string; cover?: string | null; rating?: number | null };

/** Kleine Cover als Fächer. */
function Fan({ books }: { books: Entry[] }) {
  return (
    <div className="br-s-hl">
      {books.slice(0, FAN_MAX).map((b) => (
        <span key={b.id} className="br-fan-item">
          <Cover src={b.cover} title={b.title} />
        </span>
      ))}
      {books.length > FAN_MAX && <span className="br-s-more">+{books.length - FAN_MAX}</span>}
    </div>
  );
}

/** beat: volle Herzen schlagen nacheinander von links kurz. */
function Icon({ rating, beat = false }: { rating: number; beat?: boolean }) {
  if (rating === 0)
    return beat ? (
      // ganzes Herz liegt über dem gebrochenen und verschwindet: das Herz bricht
      <span className="br-s-icon broken break">
        <i className="bi bi-heartbreak-fill" />
        <i className="bi bi-heart-fill" />
      </span>
    ) : (
      <i className="bi bi-heartbreak-fill br-s-icon broken" />
    );
  return (
    <span className={`br-s-icon${beat ? " beat" : ""}`}>
      {[1, 2, 3].map((n) => (
        <i key={n} className={`bi ${n <= rating ? "bi-heart-fill" : "bi-heart"}`} />
      ))}
    </span>
  );
}

export type Step = { rating: number; one: string; many: string };

/** Jahresrückblick als Story über der Seite: je Seite 9 s oder Antippen (linkes Drittel zurück), nach der letzten schließt sie.
 * Leere Herz-Seiten fallen weg. lead: Seiten direkt nach dem Intro. hold: so viele letzte Seiten laufen nicht ab (dort wird gewählt und geteilt). */
export function Rueckblick({ label, intro, lead = [], entries, steps, extra = [], hold = 0, onClose }: { label: string; intro: ReactNode; lead?: ReactNode[]; entries: Entry[]; steps: Step[]; extra?: ReactNode[]; hold?: number; onClose: () => void }) {
  const [slide, setSlide] = useState(0);
  const slides = [
    intro,
    ...lead,
    ...steps.flatMap((s) => {
      const books = entries.filter((b) => b.rating === s.rating);
      if (!books.length) return [];
      return [
        <>
          <Icon rating={s.rating} beat />
          <div className="br-s-num">{books.length}</div>
          <div className="br-s-label">{books.length === 1 ? s.one : s.many}</div>
          <Fan books={books} />
        </>,
      ];
    }),
    ...extra,
  ];
  const next = () => (slide + 1 < slides.length ? setSlide(slide + 1) : onClose());
  const tap = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX - r.left < r.width / 3) setSlide(Math.max(0, slide - 1));
    else next();
  };
  return (
    <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <button type="button" className="br-story" aria-label={`${label}, weiter`} onClick={tap}>
        <div className="br-bars">
          {slides.map((_, i) => (
            <span key={i} className={i < slide || (i === slide && i >= slides.length - hold) ? "on" : ""}>
              {i === slide && i < slides.length - hold && <span key={slide} className="br-bar-run" onAnimationEnd={next} />}
            </span>
          ))}
        </div>
        {/* key: jede Seite neu einhängen, damit Zähler und Animationen von vorn laufen */}
        <Fragment key={slide}>{slides[slide]}</Fragment>
      </button>
    </div>
  );
}
