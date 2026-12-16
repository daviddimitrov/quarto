import { useEffect, useRef, useState, type ReactNode } from "react";

import { ShareImageButton } from "../finanzen/ui";
import type { TodoApi } from "./api";
import { bothRead, extremes, shareFan, timeline, type BookYear } from "./buecher";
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

/** Jahresrückblick als Story über der Seite: je Seite 9 s oder Antippen, nach der letzten schließt sie.
 * hold: die letzte Seite läuft nicht ab (dort wird geteilt). */
export function Rueckblick({ label, intro, entries, steps, extra = [], hold = false, onClose }: { label: string; intro: ReactNode; entries: Entry[]; steps: Step[]; extra?: ReactNode[]; hold?: boolean; onClose: () => void }) {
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
            <span key={i} className={i < slide || (hold && i === slide && i === slides.length - 1) ? "on" : ""}>
              {i === slide && !(hold && i === slides.length - 1) && <span key={slide} className="br-bar-run" onAnimationEnd={next} />}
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

/** Jedes Buch ein leuchtender Balken vom Start bis zum Ende, übers Jahr gelegt. */
function Timeline({ t }: { t: NonNullable<ReturnType<typeof timeline>> }) {
  return (
    <>
      <div className="br-s-eyebrow">So lief dein Jahr</div>
      <div className="br-tl">
        {"JFMAMJJASOND".split("").map((m, i) => (
          <span key={i} className="br-tl-month" style={{ left: `${(i / 12) * 100}%` }}>
            {m}
          </span>
        ))}
        {t.bars.map((b) => (
          <div key={b.book.id} className="br-tl-row">
            <span className="br-tl-bar" style={{ left: `${b.from * 100}%`, width: `max(${(b.to - b.from) * 100}%, 6px)` }} />
            <span className={`br-tl-title${b.from > 0.55 ? " left" : ""}`} style={b.from > 0.55 ? { right: `${(1 - b.from) * 100}%` } : { left: `${b.to * 100}%` }}>
              {b.book.title}
            </span>
          </div>
        ))}
      </div>
      {t.pauseWeeks >= 2 && <div className="br-s-label">Längste Pause: {t.pauseWeeks} Wochen</div>}
    </>
  );
}

type Partner = Awaited<ReturnType<TodoApi["booksTogether"]>>[number];

/** Ihr zwei: wer wie viel gelesen hat, was ihr beide gelesen habt, wo ihr euch am wenigsten einig seid. */
function Together({ mine, p }: { mine: Book[]; p: Partner }) {
  const count = (books: { rating?: number | null }[]) => books.filter((b) => (b.rating ?? 0) > 0).length;
  const me = count(mine);
  const them = count(p.books);
  const { both, apart } = bothRead(mine, p.books);
  return (
    <>
      <div className="br-s-eyebrow">Du &amp; {p.name}</div>
      <div className="br-duel">
        {[
          ["Du", me, me > them],
          [p.name, them, them > me],
        ].map(([name, n, win]) => (
          <div key={String(name)} className={`br-duel-card${win ? " win" : ""}`}>
            <span>
              {name} {win && <i className="bi bi-trophy-fill" />}
            </span>
            <b>{n}</b>
            <span>{n === 1 ? "Buch" : "Bücher"}</span>
          </div>
        ))}
      </div>
      {both.length > 0 && (
        <>
          <div className="br-s-eyebrow">Beide gelesen</div>
          <div className="br-both">
            {both.slice(0, 3).map((b) => (
              <div key={b.title}>
                <Cover src={b.cover} />
                <div>Du <Icon rating={b.mine} /></div>
                <div>{p.name.slice(0, 1)} <Icon rating={b.theirs} /></div>
              </div>
            ))}
          </div>
        </>
      )}
      {apart && (
        <div className="br-apart">
          Am meisten uneinig: <b>{apart.title}</b>
        </div>
      )}
    </>
  );
}

/** Letzte Seite: Fächer der Lieblinge und die Zahlen als Bild zum Teilen. Cover als data-URL, sonst bleibt das Bild leer. */
function Share({ api, y }: { api: TodoApi; y: BookYear }) {
  // Bestes Buch in die Mitte, die nächsten abwechselnd links und rechts daneben
  const fan = [3, 1, 0, 2, 4].map((i) => shareFan(y.books)[i]).filter(Boolean);
  const [data, setData] = useState<Record<string, string>>({});
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void Promise.all(fan.filter((b) => b.cover).map((b) => api.bookCover(b.cover as string).then((d) => [b.id, d] as const, () => [b.id, ""] as const))).then((pairs) =>
      setData(Object.fromEntries(pairs.filter(([, d]) => d))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, y.year]);
  return (
    <>
      <div ref={ref} className="br-share">
        <div className="br-s-eyebrow">Mein Lesejahr</div>
        <div className="br-share-year">{y.year}</div>
        <div className="br-share-fan">
          {fan.map((b, i) => (
            <img key={b.id} src={data[b.id] || b.cover || ""} alt="" style={{ transform: `rotate(${(i - (fan.length - 1) / 2) * 9}deg)`, zIndex: Math.round(10 - 2 * Math.abs(i - (fan.length - 1) / 2)) }} />
          ))}
        </div>
        <div className="br-share-stats">
          <div><b>{y.read}</b>gelesen</div>
          <div><b>{y.highlights.length}</b>Lieblinge</div>
          <div><b>{y.aborted}</b>abgebrochen</div>
        </div>
        <div className="br-share-brand">QUARTO</div>
      </div>
      <span onClick={(e) => e.stopPropagation()}>
        <ShareImageButton target={ref} filename={`lesejahr-${y.year}.png`} version={Object.keys(data).join()} />
      </span>
    </>
  );
}

export function BuecherRueckblick({ api, y, onClose }: { api: TodoApi; y: BookYear; onClose: () => void }) {
  const x = extremes(y.books);
  const t = timeline(y.books, y.year);
  const [partners, setPartners] = useState<Partner[]>([]);
  useEffect(() => {
    api.booksTogether(y.year).then(setPartners, () => undefined);
  }, [api, y.year]);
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
      extra={[
        ...(x ? [<Duration key="l" title="Längste Lektüre" books={x.longest} text={x.long} />, <Duration key="s" title="Kürzeste Lektüre" books={x.shortest} text={x.short} />] : []),
        ...(t ? [<Timeline key="t" t={t} />] : []),
        ...partners.map((p) => <Together key={`p-${p.name}`} mine={y.books} p={p} />),
        <Share key="share" api={api} y={y} />,
      ]}
      hold
      onClose={onClose}
    />
  );
}
