import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { ShareImageButton } from "../finanzen/ui";
import { reducedMotion } from "../motion";
import type { TodoApi } from "./api";
import { authorOfYear, bestMonth, bothRead, crownChoices, extremes, firstYear, heightText, pageStats, stackCm, stackOf, shareFan, timeTravel, timeline, topGenre, yearKing, type BookYear } from "./buecher";
import type { Book } from "./types";

const FAN_MAX = 6;

/** Zählt alle ms Millisekunden um eins hoch bis end (bei „Bewegung reduzieren“ sofort end). */
function useCount(end: number, ms: number) {
  const [n, setN] = useState(() => (reducedMotion() ? end : 0));
  useEffect(() => {
    if (n >= end) return;
    // kurze Pause vor dem ersten Schritt, damit man das Hochzählen sieht, sobald die Seite da ist
    const t = setTimeout(() => setN(n + 1), n === 0 ? ms + 400 : ms);
    return () => clearTimeout(t);
  }, [n, end, ms]);
  return Math.min(n, end);
}

/** Dauer des Hochzählens in ms: kleine Zahlen gemächlich (10 ≈ 1 s), große kaum länger (4.000 ≈ 2,2 s). */
export function countMs(end: number): number {
  return Math.round(Math.min(2200, 450 + 550 * Math.log10(Math.max(1, end))));
}

/** Zählt von 0 bis to, schnell anfangend und weich auslaufend, damit große Zahlen nicht ewig dauern. */
function Count({ to, format = String }: { to: number; format?: (n: number) => string }) {
  const [v, setV] = useState(() => (reducedMotion() ? to : 0));
  useEffect(() => {
    if (reducedMotion()) return;
    const t0 = performance.now() + 400; // kurze Pause, damit man den Start sieht
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - t0) / countMs(to)));
      setV(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{format(v)}</>;
}

/** Cover oder, wenn keins gefunden wurde, eine Fläche im Bereichsverlauf mit dem Titel. */
export function Cover({ src, title, className = "book-cover", eager = false }: { src?: string | null; title?: string; className?: string; eager?: boolean }) {
  return src ? (
    <img className={className} src={src} alt="" loading={eager ? "eager" : "lazy"} />
  ) : (
    <div className={`${className} empty`}>
      <span>{title}</span>
    </div>
  );
}

/** Gehirn (Tabler Icons, MIT), gebrochen mit Riss. Sachbücher bekommen Gehirne statt Herzen. */
export function Brain({ on = true, broken = false }: { on?: boolean; broken?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={`brain${on ? "" : " off"}${broken ? " broken" : ""}`} aria-hidden="true">
      <path d="M15.5 13a3.5 3.5 0 0 0 -3.5 3.5v1a3.5 3.5 0 0 0 7 0v-1.8" />
      <path d="M8.5 13a3.5 3.5 0 0 1 3.5 3.5v1a3.5 3.5 0 0 1 -7 0v-1.8" />
      <path d="M17.5 16a3.5 3.5 0 0 0 0 -7h-.5" />
      <path d="M19 9.3v-2.8a3.5 3.5 0 0 0 -7 0" />
      <path d="M6.5 16a3.5 3.5 0 0 1 0 -7h.5" />
      <path d="M5 9.3v-2.8a3.5 3.5 0 0 1 7 0v10" />
      {broken && <path className="crack" d="M13 2.5l-2.5 5 3 2.5-3 4 2 3" />}
    </svg>
  );
}

/** Was im Rückblick vorkommt: Bücher oder Filme und Staffeln. */
export type Entry = { id: string; title?: string; cover?: string | null; rating?: number | null; sachbuch?: boolean; n?: number };

/** Kleine Cover als Fächer. */
function Fan({ books }: { books: Entry[] }) {
  return (
    <div className="br-s-hl">
      {books.slice(0, FAN_MAX).map((b) => (
        <span key={b.id} className="br-fan-item">
          <Cover src={b.cover} title={b.title} />
          {(b.n ?? 1) > 1 && (
            <span className="again-pill" aria-label="noch mal gelesen">
              <i className="bi bi-arrow-repeat" />
            </span>
          )}
        </span>
      ))}
      {books.length > FAN_MAX && <span className="br-s-more">+{books.length - FAN_MAX}</span>}
    </div>
  );
}

/** beat: volle Herzen/Gehirne schlagen nacheinander von links kurz. */
function Icon({ rating, brain = false, beat = false }: { rating: number; brain?: boolean; beat?: boolean }) {
  if (brain)
    return (
      <span className={`br-s-icon brains${beat ? " beat" : ""}`}>
        {rating === 0 ? <Brain broken /> : [1, 2, 3].map((n) => <Brain key={n} on={n <= rating} />)}
      </span>
    );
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

/** brain: Seite für Sachbücher (Gehirne), sonst nur Romane bzw. Filme */
export type Step = { rating: number; one: string; many: string; brain?: boolean };

const STEPS: Step[] = [
  { rating: 0, one: "Buch abgebrochen", many: "Bücher abgebrochen" },
  { rating: 1, one: "Buch mit einem Herz", many: "Bücher mit einem Herz" },
  { rating: 2, one: "Buch mit zwei Herzen", many: "Bücher mit zwei Herzen" },
  { rating: 0, one: "Sachbuch abgebrochen", many: "Sachbücher abgebrochen", brain: true },
  { rating: 1, one: "Sachbuch mit einem Gehirn", many: "Sachbücher mit einem Gehirn", brain: true },
  { rating: 2, one: "Sachbuch mit zwei Gehirnen", many: "Sachbücher mit zwei Gehirnen", brain: true },
  { rating: 3, one: "Highlight mit drei Gehirnen", many: "Highlights mit drei Gehirnen", brain: true },
  { rating: 3, one: "Highlight mit drei Herzen", many: "Highlights mit drei Herzen" },
];

/** Jahresrückblick als Story über der Seite: je Seite 9 s oder Antippen (linkes Drittel zurück), nach der letzten schließt sie.
 * Leere Herz-Seiten fallen weg. lead: Seiten direkt nach dem Intro. hold: so viele letzte Seiten laufen nicht ab (dort wird gewählt und geteilt). */
export function Rueckblick({ label, intro, lead = [], entries, steps, extra = [], hold = 0, onClose }: { label: string; intro: ReactNode; lead?: ReactNode[]; entries: Entry[]; steps: Step[]; extra?: ReactNode[]; hold?: number; onClose: () => void }) {
  const [slide, setSlide] = useState(0);
  const slides = [
    intro,
    ...lead,
    ...steps.flatMap((s) => {
      const books = entries.filter((b) => b.rating === s.rating && !!b.sachbuch === !!s.brain);
      if (!books.length) return [];
      return [
        <>
          <Icon rating={s.rating} brain={s.brain} beat />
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

/** Seite mit großem Cover (bei Gleichstand mehreren) und der Dauer. */
function Duration({ title, books, text }: { title: string; books: Entry[]; text: string }) {
  return (
    <>
      <div className="br-s-eyebrow">{title}</div>
      <div className="br-s-hl br-s-big">
        {books.slice(0, FAN_MAX).map((b) => (
          <Cover key={b.id} src={b.cover} title={b.title} />
        ))}
      </div>
      <div className="br-s-num br-s-dur">
        <Count to={parseInt(text, 10)} format={(n) => text.replace(/\d+/, String(n))} />
      </div>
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
        {t.bars.map((b, i) => (
          <div key={b.book.id} className="br-tl-row">
            {/* Balken ziehen sich nacheinander von links, der Titel erscheint danach */}
            <span className="br-tl-bar" style={{ left: `${b.from * 100}%`, width: `max(${(b.to - b.from) * 100}%, 6px)`, animationDelay: `${0.3 + i * 0.25}s` }} />
            <span
              className={`br-tl-title${b.from > 0.55 ? " left" : ""}`}
              style={{ ...(b.from > 0.55 ? { right: `${(1 - b.from) * 100}%` } : { left: `${b.to * 100}%` }), animationDelay: `${0.6 + i * 0.25}s` }}
            >
              {b.book.title}
            </span>
          </div>
        ))}
      </div>
      {t.pauseWeeks >= 2 && <div className="br-s-label">Längste Pause: {t.pauseWeeks} Wochen</div>}
    </>
  );
}

/** Eine Rückblick-Seite mit Überschrift, großem Wert, Zusatz und Cover-Fächer. */
function Feature({ eyebrow, value, label, books }: { eyebrow: string; value: string; label: string; books: Entry[] }) {
  return (
    <>
      <div className="br-s-eyebrow">{eyebrow}</div>
      <div className="br-s-value">{value}</div>
      <div className="br-s-label">{label}</div>
      <Fan books={books} />
    </>
  );
}

/** Noch mal gelesen: Anzahl und Cover. */
function Again({ books }: { books: Book[] }) {
  return (
    <>
      <div className="br-s-eyebrow">
        <i className="bi bi-arrow-repeat" /> Erneut gelesen
      </div>
      <div className="br-s-num">
        <Count to={books.length} />
      </div>
      <div className="br-s-label">{books.length === 1 ? "Buch noch mal gelesen" : "Bücher noch mal gelesen"}</div>
      <Fan books={books} />
    </>
  );
}

/** Buch des Jahres antippen: Krone drauf, eine je Jahr. */
function Crown({ books, crowned, onCrown }: { books: Book[]; crowned: string | null; onCrown: (b: Book) => void }) {
  return (
    <>
      <div className="br-s-eyebrow">Dein Buch des Jahres</div>
      <div className="br-s-label">Tipp eins an</div>
      <div className="br-crown-pick">
        {books.map((b) => (
          <span
            key={b.id}
            role="button"
            tabIndex={0}
            aria-label={`${b.title} zum Buch des Jahres machen`}
            className={b.id === crowned ? "on" : ""}
            onClick={(e) => {
              e.stopPropagation();
              onCrown(b);
            }}
          >
            {b.id === crowned && <i className="bi bi-award-fill br-crown" />}
            <Cover src={b.cover} title={b.title} />
          </span>
        ))}
      </div>
    </>
  );
}

const fmt = (n: number) => n.toLocaleString("de-DE");

/** Seiten gesamt, Stapelhöhe (Vergleich von Claude Haiku, sonst nur die Höhe), dickstes und dünnstes Buch. */
function pageSlides(p: NonNullable<ReturnType<typeof pageStats>>, cm: number, compare: string | null) {
  const big = p.thickest[0].pages as number;
  return [
    <Fragment key="pg">
      <div className="br-s-eyebrow">Seiten gelesen</div>
      <div className="br-s-num br-s-pg">
        <Count to={p.total} format={fmt} />
      </div>
      <div className="br-s-label">in {p.books.length} Büchern</div>
      <Fan books={p.books} />
    </Fragment>,
    <Fragment key="hoch">
      <div className="br-s-eyebrow">Übereinander gestapelt</div>
      <div className="br-s-num br-s-pg">
        <Count to={cm} format={heightText} />
      </div>
      {compare && (
        // erscheint erst, wenn die Höhe fertig hochgezählt ist (400 ms Pause + Zähldauer)
        <div className="br-s-label br-after" style={{ animationDelay: `${400 + countMs(cm)}ms` }}>
          so hoch wie {compare}
        </div>
      )}
    </Fragment>,
    <Fragment key="tt">
      <div className="br-s-eyebrow">Dick &amp; dünn</div>
      <div className="br-tt">
        {(
          [
            ["Dickstes", p.thickest[0]],
            ["Dünnstes", p.thinnest[0]],
          ] as const
        ).map(([label, b]) => {
          // Höhe der Cover im Verhältnis der Seitenzahlen
          const h = Math.max(44, Math.round((190 * (b.pages as number)) / big));
          return (
            <div key={label} className="br-tt-col">
              <div className="br-tt-cover" style={{ height: `${h}px` }}>
                <Cover src={b.cover} title={b.title} />
              </div>
              <b>
                <Count to={b.pages as number} format={fmt} />
              </b>
              <span>{label}</span>
            </div>
          );
        })}
      </div>
    </Fragment>,
  ];
}

/** Du und die andere Person: zwei Bücherstapel nebeneinander, Höhe im Verhältnis. */
function StackDuel({ me, name, them }: { me: number; name: string; them: number }) {
  const max = Math.max(me, them);
  const diff = Math.abs(me - them);
  const text = diff === 0 ? "Eure Stapel sind gleich hoch" : `${me > them ? "Dein" : `${name}s`} Stapel ist ${heightText(diff)} höher`;
  // erst wenn der größere Stapel fertig gewachsen ist, leuchtet er auf
  const [grown, setGrown] = useState(reducedMotion);
  return (
    <>
      <div className="br-s-eyebrow">Du &amp; {name}</div>
      <div className="br-stacks">
        {(
          [
            ["Du", me],
            [name, them],
          ] as const
        ).map(([who, cm]) => {
          const h = Math.max(4, Math.round((240 * cm) / max));
          return (
            <div key={who} className={`br-stack${grown && cm === max ? " win" : ""}`}>
              <b>{heightText(cm)}</b>
              {/* Dauer proportional zur Höhe (100 px/s): beide wachsen gleich schnell, der kleinere ist eher fertig */}
              <span className="br-stack-bar" style={{ height: `${h}px`, animationDuration: `${h / 100}s` }} onAnimationEnd={() => cm === max && setGrown(true)} />
              <span>{who}</span>
            </div>
          );
        })}
      </div>
      <div className={`br-s-label br-later${grown ? " on" : ""}`}>{text}</div>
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
  // gleich schnell zählen: die kleinere Zahl ist eher fertig; Pokal und Leuchten erst, wenn beide fertig sind
  const shown = [useCount(me, 70), useCount(them, 70)];
  const done = shown[0] === me && shown[1] === them;
  return (
    <>
      <div className="br-s-eyebrow">Du &amp; {p.name}</div>
      <div className="br-duel">
        {[
          ["Du", me, me > them, shown[0]],
          [p.name, them, them > me, shown[1]],
        ].map(([name, n, win, now]) => (
          <div key={String(name)} className={`br-duel-card${done && win ? " win" : ""}`}>
            <span>
              {name} {done && win && <i className="bi bi-trophy-fill" />}
            </span>
            <b>{now}</b>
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
                <Cover src={b.cover} title={b.title} />
                <div>Du <Icon rating={b.mine} brain={b.sachbuch} /></div>
                <div>{p.name.slice(0, 1)} <Icon rating={b.theirs} brain={b.sachbuch} /></div>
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
function Share({ api, y, crowned }: { api: TodoApi; y: BookYear; crowned: string | null }) {
  // Buch des Jahres (sonst das beste) in die Mitte, die nächsten abwechselnd links und rechts daneben
  const king = y.books.find((b) => b.id === crowned) ?? yearKing(y.books);
  const best = king ? [king, ...shareFan(y.books.filter((b) => b !== king)).slice(0, 4)] : shareFan(y.books);
  const fan = [3, 1, 0, 2, 4].map((i) => best[i]).filter(Boolean);
  const pages = pageStats(y.books);
  const [data, setData] = useState<Record<string, string>>({});
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void Promise.all(fan.filter((b) => b.cover).map((b) => api.bookCover(b.cover as string).then((d) => [b.id, d] as const, () => [b.id, ""] as const))).then((pairs) =>
      setData(Object.fromEntries(pairs.filter(([, d]) => d))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, y.year, crowned]);
  return (
    <>
      <div ref={ref} className="br-share">
        <div className="br-s-eyebrow">Mein Lesejahr</div>
        <div className="br-share-year">{y.year}</div>
        <div className="br-share-fan">
          {fan.map((b, i) => (
            <span key={b.id} className={`br-share-book${b === king ? " king" : ""}`} style={{ transform: `rotate(${(i - (fan.length - 1) / 2) * 9}deg)`, zIndex: Math.round(10 - 2 * Math.abs(i - (fan.length - 1) / 2)) }}>
              {b === king && <i className="bi bi-award-fill br-crown" />}
              {data[b.id] || b.cover ? <img src={data[b.id] || b.cover || ""} alt="" /> : <Cover title={b.title} />}
            </span>
          ))}
        </div>
        {king && (
          <div className="br-share-king">
            Buch des Jahres: <b>{king.title}</b>
          </div>
        )}
        <div className="br-share-stats">
          <div><b>{y.read}</b>gelesen</div>
          <div><b>{y.highlights.length}</b>Lieblinge</div>
          {pages && <div><b>{fmt(pages.total)}</b>Seiten</div>}
        </div>
        <div className="br-share-brand">QUARTO</div>
      </div>
      <span onClick={(e) => e.stopPropagation()}>
        <ShareImageButton target={ref} filename={`lesejahr-${y.year}.png`} version={Object.keys(data).join()} />
      </span>
    </>
  );
}

export function BuecherRueckblick({ api, y, onCrown, onClose }: { api: TodoApi; y: BookYear; onCrown: (b: Book) => void; onClose: () => void }) {
  const x = extremes(y.books);
  const pages = pageStats(y.books);
  const cm = pages ? stackCm(pages.total, pages.books.length) : 0;
  const [compare, setCompare] = useState<string | null>(null);
  useEffect(() => {
    if (cm) api.bookHeight(cm).then(setCompare, () => undefined);
  }, [api, cm]);
  const t = timeline(y.books, y.year);
  const month = bestMonth(y.books);
  const genre = topGenre(y.books);
  const author = authorOfYear(y.books);
  const time = timeTravel(y.books);
  const choices = crownChoices(y.books);
  const again = y.books.filter((b) => (b.n ?? 1) > 1);
  const [crowned, setCrowned] = useState<string | null>(y.books.find((b) => b.crown)?.id ?? null);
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
          <div className="br-s-num">
            <Count to={y.read} />
          </div>
          <div className="br-s-label">{y.read === 1 ? "Buch gelesen" : "Bücher gelesen"}</div>
        </>
      }
      // Spannungsbogen: Mengen, wie das Jahr lief, Geschmack, dann die Bewertungen bis zu den Highlights, ihr zwei, Buch des Jahres
      lead={[
        ...(pages ? pageSlides(pages, cm, compare) : []),
        ...(t ? [<Timeline key="t" t={t} />] : []),
        ...(month ? [<Feature key="m" eyebrow="Stärkster Lesemonat" value={month.month} label={`${month.books.length} Bücher fertig gelesen`} books={month.books} />] : []),
        ...(x ? [<Duration key="l" title="Längste Lektüre" books={x.longest} text={x.long} />, <Duration key="s" title="Kürzeste Lektüre" books={x.shortest} text={x.short} />] : []),
        ...(genre ? [<Feature key="g" eyebrow="Lieblingsgenre" value={genre.genre} label={`${genre.books.length} Bücher`} books={genre.books} />] : []),
        ...(author ? [<Feature key="a" eyebrow="Autor:in des Jahres" value={author.author} label={`${author.books.length} Bücher`} books={author.books} />] : []),
        ...(time
          ? [<Feature key="z" eyebrow="Zeitreise" value={`${firstYear(time.oldest)} – ${firstYear(time.newest)}`} label={`Im Schnitt erschienen ${time.avg}`} books={[time.oldest, time.newest]} />]
          : []),
        ...(again.length ? [<Again key="again" books={again} />] : []),
      ]}
      entries={y.books}
      steps={STEPS}
      extra={[
        ...partners.flatMap((p) => [
          <Together key={`p-${p.name}`} mine={y.books} p={p} />,
          ...(pages && stackOf(p.books) > 0 ? [<StackDuel key={`st-${p.name}`} me={cm} name={p.name} them={stackOf(p.books)} />] : []),
        ]),
        ...(choices.length > 1
          ? [
              <Crown
                key="c"
                books={choices}
                crowned={crowned}
                onCrown={(b) => {
                  setCrowned(b.id);
                  onCrown(b);
                }}
              />,
            ]
          : []),
        <Share key="share" api={api} y={y} crowned={crowned} />,
      ]}
      hold={choices.length > 1 ? 2 : 1}
      onClose={onClose}
    />
  );
}
