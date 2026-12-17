import { useEffect, useRef, useState } from "react";

import { errorText, type TodoApi } from "./api";
import { countdown, sameBook, durationText, publishedText, ratedBy, readHours, readings, recommendPrompt, reviewYear, shelves, sinceText, yearKing, yearReview, type BookYear } from "./buecher";
import { Brain, BuecherRueckblick, Cover } from "./BuecherRueckblick";
import type { TodoStore } from "./store";
import type { Book, BookFeed, BookHit, OtherBook } from "./types";

type BookPatch = Partial<Pick<Book, "status" | "rating" | "cover" | "started" | "finished" | "crown" | "sachbuch" | "pages" | "year" | "days">>;

/** Bewertung der anderen (und im fremden Fenster die eigene): nur wer das Buch gelesen hat. */
function RatedBy({ list }: { list: ReturnType<typeof ratedBy> }) {
  return (
    <>
      {list.map((o) => (
        <div key={o.name} className="other-rating">
          <i className="bi bi-person-heart" /> {o.name} <Hearts rating={o.rating} brain={o.sachbuch} />
        </div>
      ))}
    </>
  );
}

/** Pille unten auf dem Cover: noch mal gelesen, ab der 3. Lesung mit Anzahl. */
function Again({ n }: { n?: number }) {
  if (!n || n < 2) return null;
  return (
    <span className="again-pill" aria-label={`${n}. Lesung`}>
      <i className="bi bi-arrow-repeat" />
      {n > 2 && `${n}×`}
    </span>
  );
}
import "./buecher.css";

const BOOKS = "books";
const RATING_NAMES = ["abgebrochen", "Okay", "Gut", "Liebling"];

/** 1 bis 3 Herzen, 0 = gebrochenes Herz (abgebrochen). brain: Gehirne fürs Sachbuch. */
export function Hearts({ rating, big = false, brain = false }: { rating: number; big?: boolean; brain?: boolean }) {
  if (brain)
    return (
      <span className={`hearts brains${big ? " big" : ""}`} aria-label={rating === 0 ? "abgebrochen" : `${rating} von 3 Gehirnen`}>
        {rating === 0 ? <Brain broken /> : [1, 2, 3].map((n) => <Brain key={n} on={n <= rating} />)}
      </span>
    );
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

/** Bücher: Lese ich gerade, Merkliste, Regal nach Herzen. Suche über Google Books. */
export function Buecher({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [items, setItems] = useState<Book[] | null>(() => store.cached<Book[]>(BOOKS));
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BookHit[] | "error" | null>(null);
  const [rate, setRateBook] = useState<Book | null>(null);
  const [covers, setCovers] = useState<BookHit[] | "loading" | "error" | null>(null);
  const [edit, setEdit] = useState<"rate" | "dur" | "pages" | null>(null);
  // Gelesenes nachtragen: Lesejahr und Tage wählen, bevor die Herzen es speichern
  const [late, setLate] = useState<{ year: number; days: string; fresh: boolean } | null>(null);
  const setRate = (b: Book | null) => {
    setRateBook(b);
    setCovers(null);
    setEdit(null);
    setLate(null);
  };
  // Andere Ausgaben desselben Buchs zur Auswahl, falls das automatische Cover falsch ist
  const findCovers = (b: Book) => {
    setCovers("loading");
    api
      .searchBooks(`${b.title} ${b.author}`)
      .then((hits) => setCovers(hits.filter((h) => h.cover)))
      .catch(() => setCovers("error"));
  };
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState("");
  // Startseite (null) oder Unterseite eines Lesejahrs
  const [year, setYear] = useState<number | null>(null);
  const [story, setStory] = useState<BookYear | null>(null);
  // Was die anderen lesen und zuletzt beendet haben: Chip je Person, pulsiert pink bei Neuem
  const [feed, setFeed] = useState<BookFeed[]>([]);
  const [chip, setChip] = useState<string | null>(null);
  // Stand vor dem Öffnen: was damals neu war, bleibt im Fenster getönt
  const [tint, setTint] = useState<Record<string, string>>({});
  // Geöffnetes Buch einer anderen Person
  const [peek, setPeek] = useState<(OtherBook & { name: string }) | null>(null);
  const searchSeq = useRef(0);

  const keep = (list: Book[]) => {
    setItems(list);
    store.remember(BOOKS, list);
  };
  const load = () => {
    api
      .books()
      .then(keep)
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
    api.booksFeed().then(setFeed, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const closePeek = (b: OtherBook, keep: boolean) => {
    setPeek(null);
    if (keep) add({ ...b, googleId: b.id }, "merk");
  };
  // Öffnen gilt als gesehen: das Glühen geht aus, Neues bleibt im Fenster noch getönt
  const openChip = (f: BookFeed) => {
    setChip(chip === f.id ? null : f.id);
    if (f.at <= f.seen) return;
    api.seenFeed(f.id, f.at).catch(() => undefined);
    setTint({ ...tint, [f.id]: f.seen });
    setFeed(feed.map((x) => (x.id === f.id ? { ...x, seen: f.at } : x)));
  };
  const shownFeed = feed.find((f) => f.id === chip);
  const fresh = (b: OtherBook) => shownFeed !== undefined && (b.at ?? "") > (tint[shownFeed.id] ?? shownFeed.seen);
  const onMyList = (title: string) => (items ?? []).some((b) => b.title.toLowerCase() === title.toLowerCase());
  // Schon gelesen (auch andere Ausgabe, gleicher Titel + Autor): Suche bietet „Noch mal lesen“ an
  const readBefore = (hit: BookHit) => (items ?? []).find((b) => b.status === "gelesen" && sameBook(b, hit));

  // Suche mit kurzer Pause nach dem Tippen; ältere Antworten werden verworfen
  useEffect(() => {
    const q = query.trim();
    const seq = ++searchSeq.current;
    if (q.length < 2) {
      setResults(null);
      return;
    }
    const timer = setTimeout(() => {
      api
        .searchBooks(q)
        .then((r) => seq === searchSeq.current && setResults(r))
        .catch((e: unknown) => {
          if (seq !== searchSeq.current) return;
          setResults("error");
          setMessage(errorText(e, ""));
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [api, query]);

  const add = (hit: BookHit, status: "merk" | "lese") => {
    setQuery("");
    setResults(null);
    api
      .addBook(hit, status)
      .then((b) => {
        keep([...(items ?? []).filter((x) => x.id !== b.id), b]);
        setMessage(`${b.title} ${status === "lese" ? "liest du jetzt" : "gemerkt"}.`);
      })
      .catch((e: unknown) => setMessage(errorText(e, "Hinzufügen hat nicht geklappt.")));
  };

  // Aus der Suche als gelesen nachtragen: erst merken, dann gleich bewerten, Cover zur Auswahl
  const addRead = (hit: BookHit) => {
    setQuery("");
    setResults(null);
    api
      .addBook(hit, "merk")
      .then((b) => {
        const fresh = !(items ?? []).some((x) => x.id === b.id);
        keep([...(items ?? []).filter((x) => x.id !== b.id), b]);
        setRate(b);
        setEdit("rate");
        setLate({ year: new Date().getFullYear(), days: "", fresh });
        findCovers(b);
      })
      .catch((e: unknown) => setMessage(errorText(e, "Hinzufügen hat nicht geklappt.")));
  };

  // Nachtrag ohne Herzen geschlossen: neu angelegtes Buch wieder weg, nicht auf die Merkliste
  const close = () => {
    if (late?.fresh && rate) {
      keep((items ?? []).filter((x) => x.id !== rate.id));
      api.deleteBook(rate.id).catch(load);
    }
    setRate(null);
  };

  // stay: Dialog bleibt offen (Start/Ende bearbeiten)
  const change = (b: Book, patch: BookPatch, stay = false) => {
    if (stay) setRateBook({ ...b, ...patch });
    else setRate(null);
    keep((items ?? []).map((x) => (x.id === b.id ? { ...x, ...patch } : x)));
    api
      .updateBook(b.id, patch)
      .then((saved) => keep((store.cached<Book[]>(BOOKS) ?? []).map((x) => (x.id === saved.id ? saved : x))))
      .catch(() => {
        window.alert("Konnte nicht gespeichert werden.");
        load();
      });
  };

  const readAgain = (b: Book) => {
    setRate(null);
    setQuery("");
    setResults(null);
    api
      .updateBook(b.id, { again: true })
      .then((saved) => {
        keep((store.cached<Book[]>(BOOKS) ?? []).map((x) => (x.id === saved.id ? saved : x)));
        setMessage(`${saved.title} liest du jetzt zum ${(saved.reads?.length ?? 0) + 1}. Mal.`);
      })
      .catch(() => window.alert("Konnte nicht gespeichert werden."));
  };

  // Buch des Jahres: Krone wandert innerhalb des Lesejahrs (auch auf eine frühere Lesung, daher year)
  const crown = (b: Book) => {
    keep((items ?? []).map((x) => (x.year === b.year ? { ...x, crown: x.id === b.id } : x)));
    api
      .updateBook(b.id, { crown: true, year: b.year ?? undefined })
      .then(load)
      .catch(() => {
        window.alert("Konnte nicht gespeichert werden.");
        load();
      });
  };
  // Regal und Rückblick zeigen Lesungen, das Menü immer das Buch selbst
  const open = (b: Book) => setRate((items ?? []).find((x) => x.id === b.id) ?? b);
  const allReads = readings(items ?? []);

  const remove = (b: Book) => {
    if (!window.confirm(`${b.title} entfernen?`)) return;
    setRate(null);
    keep((items ?? []).filter((x) => x.id !== b.id));
    api.deleteBook(b.id).catch(() => {
      window.alert("Konnte nicht entfernt werden.");
      load();
    });
  };

  const reading = (items ?? []).filter((b) => b.status === "lese");
  const wish = (items ?? []).filter((b) => b.status === "merk");
  // Erscheint bald: genaues Datum in der Zukunft, nächstes zuerst
  const soon = wish.filter((b) => countdown(b.published)).sort((a, b) => String(a.published).localeCompare(String(b.published)));
  const strip = (name: string, list: Book[], isSoon: boolean) =>
    list.length > 0 && (
      <>
        <div className={`section-head static${isSoon ? " soon-head" : ""}`}>
          <span>{name}</span>
          <span className="mono muted">{list.length}</span>
          <span className="rule" />
        </div>
        <div className="book-strip">
          {list.map((b) => (
            <div key={b.id} className={`book-mini${isSoon ? " soon" : ""}`}>
              <button type="button" className="book-mini-cover" aria-label={`${b.title} öffnen`} onClick={() => setRate(b)}>
                <Cover src={b.cover} title={b.title} eager />
                {isSoon && <span className="soon-pill">{countdown(b.published)}</span>}
              </button>
            </div>
          ))}
        </div>
      </>
    );
  // Beim Nachtrag oben (Cover zuerst wählen), sonst ganz unten
  const coverPick = rate && covers && (
      <div className="cover-pick">
        {covers === "loading" && <div className="empty">Cover werden gesucht …</div>}
        {covers === "error" && <div className="empty">Suche nicht erreichbar</div>}
        {Array.isArray(covers) && covers.length === 0 && <div className="empty">Keine Cover gefunden</div>}
        {Array.isArray(covers) &&
          covers.map((h) => (
            <button key={h.googleId} type="button" aria-label={`Cover von ${h.title}`} onClick={() => change(rate, { cover: h.cover }, late !== null)}>
              <Cover src={h.cover} title={h.title} />
            </button>
          ))}
      </div>
  );
  const years = yearReview(allReads);
  const shown = years.find((y) => y.year === year);
  const januar = years.find((y) => y.year === reviewYear());

  return (
    <section className="media books">
      {shown ? (
        <>
          <div className="br-head">
            <button type="button" className="chip-btn" onClick={() => setYear(null)}>
              <i className="bi bi-chevron-left" /> Bücher
            </button>
            {shown.year < new Date().getFullYear() && (
              <button type="button" className="chip-btn br-chip" onClick={() => setStory(shown)}>
                <i className="bi bi-stars" /> Jahresrückblick
              </button>
            )}
          </div>
          <div className="br-year">{shown.year}</div>
          {[yearKing(shown.books)]
            .filter((b) => b !== undefined)
            .map((b) => (
              <button key={b.id} type="button" className="row br-king" onClick={() => open(b)}>
                <Cover src={b.cover} title={b.title} />
                <span>
                  <span className="br-king-label">
                    <i className="bi bi-award-fill" /> Buch des Jahres
                  </span>
                  <span className="br-king-title">{b.title}</span>
                  <span className="media-where mono">{b.author}</span>
                </span>
              </button>
            ))}
          {[false, true].map((sach) => {
            // Romane oben, Sachbücher als eigener Block darunter
            const list = shelves(allReads.filter((b) => b.year === shown.year && !!b.sachbuch === sach));
            return (
              <div key={String(sach)}>
                {sach && list.length > 0 && (
                  <div className="shelf-block">
                    <Brain /> Sachbücher
                  </div>
                )}
                {list.map((s) => (
                  <section key={s.name} className="shelf">
                    <div className="section-head static">
                      <span>{s.name}</span>
                      <Hearts rating={s.rating} brain={sach} />
                      <span className="mono muted">{s.books.length}</span>
                      <span className="rule" />
                    </div>
                    <div className="shelf-grid">
                      {s.books.map((b) => (
                        <button key={b.id} type="button" className="shelf-book" onClick={() => open(b)}>
                          <span className="again-wrap">
                            <Cover src={b.cover} title={b.title} />
                            <Again n={b.n} />
                          </span>
                          <span className="shelf-title">{b.title}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            );
          })}
        </>
      ) : (
        <>
          <div className="media-search">
            <div className="quick">
              <i className="bi bi-search" />
              <input
                type="search"
                aria-label="Buch suchen"
                placeholder="Buch hinzufügen"
                autoComplete="off"
                enterKeyHint="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {/* Leeres Feld schließt auch die Vorschläge */}
              {query && (
                <button type="button" className="info-btn search-clear" aria-label="Suche löschen" onClick={() => setQuery("")}>
                  <i className="bi bi-x-circle-fill" />
                </button>
              )}
            </div>
            {results && (
              <div className="media-results">
                {results === "error" && <div className="empty">Suche nicht erreichbar</div>}
                {results !== "error" && results.length === 0 && <div className="empty">Nichts gefunden</div>}
                {results !== "error" &&
                  results.map((r) => {
                    const old = readBefore(r);
                    return (
                      <div key={r.googleId} className="media-result">
                        <Cover src={r.cover} title={r.title} className="media-poster" />
                        <span className="media-result-title">
                          {r.title}
                          <br />
                          <span className="muted small">
                            {r.author}
                            {r.published ? ` · ${r.published.slice(0, 4)}` : ""}
                          </span>
                          {ratedBy(feed, r).map((o) => (
                            <span key={o.name} className="read-before">
                              <i className="bi bi-person-heart" /> {o.name} <Hearts rating={o.rating} brain={o.sachbuch} />
                            </span>
                          ))}
                          {old && (
                            <span className="read-before">
                              <i className="bi bi-arrow-repeat" /> schon gelesen {old.year} <Hearts rating={old.rating ?? 0} brain={old.sachbuch} />
                            </span>
                          )}
                        </span>
                        {old ? (
                          <button type="button" className="chip-btn" onClick={() => readAgain(old)}>
                            Noch mal lesen
                          </button>
                        ) : (
                          <>
                            <button type="button" className="chip-btn" onClick={() => add(r, "merk")}>
                              Merken
                            </button>
                            <button type="button" className="chip-btn" onClick={() => add(r, "lese")}>
                              Lese ich
                            </button>
                            <button type="button" className="chip-btn" onClick={() => addRead(r)}>
                              Gelesen
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
          <p className="small muted media-msg">{message}</p>

          {items?.length === 0 && <div className="empty">Noch keine Bücher. Oben nach einem Buch suchen.</div>}

          {januar && (
            <button type="button" className="chip-btn br-chip br-januar" onClick={() => setStory(januar)}>
              <i className="bi bi-stars" /> Jahresrückblick {januar.year}
            </button>
          )}

          {(reading.length > 0 || feed.length > 0) && (
            <div className="read-head">
              <div className="section-head static">
                <span>Lese ich gerade</span>
                {reading.length > 0 && <span className="mono muted">{reading.length}</span>}
                <span className="rule" />
                {feed.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`their-chip${chip === f.id ? " on" : ""}${f.at > f.seen ? " news" : ""}`}
                    aria-expanded={chip === f.id}
                    aria-label={f.at > f.seen ? `${f.name}: Neues` : f.name}
                    onClick={() => openChip(f)}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
              {shownFeed && (
                <>
                  <button type="button" className="their-shade" aria-label="Schließen" onClick={() => setChip(null)} />
                  <div className="their-pop">
                    <div className="their-label">{shownFeed.name} liest gerade</div>
                    {shownFeed.reading.length === 0 && <div className="their-none">gerade nichts</div>}
                    {shownFeed.reading.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        className={`their-item${fresh(b) ? " fresh" : ""}`}
                        onClick={() => {
                          setChip(null);
                          setPeek({ ...b, name: shownFeed.name });
                        }}
                      >
                        <Cover src={b.cover} title={b.title} eager />
                        <span>
                          {b.title}
                          <small>
                            {b.at ? `liest ${b.again ? "noch mal " : ""}${sinceText(b.at)}` : b.author}
                          </small>
                        </span>
                      </button>
                    ))}
                    {shownFeed.last && (
                      <>
                        <div className="their-label sep">Zuletzt beendet</div>
                        <button
                          type="button"
                          className={`their-item${fresh(shownFeed.last) ? " fresh" : ""}`}
                          onClick={() => {
                            setChip(null);
                            if (shownFeed.last) setPeek({ ...shownFeed.last, name: shownFeed.name });
                          }}
                        >
                          <Cover src={shownFeed.last.cover} title={shownFeed.last.title} eager />
                          <span>
                            {shownFeed.last.title}
                            <small>{shownFeed.last.rating === 0 ? "abgebrochen" : shownFeed.last.again ? "noch mal gelesen" : "gelesen"}</small>
                          </span>
                          <Hearts rating={shownFeed.last.rating ?? 0} brain={shownFeed.last.sachbuch} />
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {reading.length > 0 && (
            <div className="read-carousel">
              {reading.map((b) => (
                <div key={b.id} className="read-slide">
                  <button type="button" className="read-cover again-wrap" aria-label={`${b.title} öffnen`} onClick={() => setRate(b)}>
                    <Cover src={b.cover} title={b.title} eager />
                    <Again n={(b.reads?.length ?? 0) + 1} />
                  </button>
                  {b.started && (
                    <span className="read-since">
                      <i className="bi bi-hourglass-split" /> {sinceText(b.started)}
                      {b.reads?.length ? ` · zum ${b.reads.length + 1}. Mal` : ""}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {strip("Erscheint bald", soon, true)}
          {strip("Merkliste", wish.filter((b) => !soon.includes(b)), false)}

          {years.length > 0 && (
            <>
              <div className="section-head static">
                <span>Gelesen</span>
                <span className="rule" />
              </div>
              {years.map((y) => (
                <button key={y.year} type="button" className="row br-row" onClick={() => {
                    setYear(y.year);
                    window.scrollTo(0, 0);
                  }}>
                  <span className="br-row-year">{y.year}</span>
                  <span className="br-row-stats">
                    <span>
                      <b>{y.read}</b> gelesen
                    </span>
                    {y.aborted > 0 && (
                      <span>
                        <i className="bi bi-heartbreak-fill" /> <b>{y.aborted}</b>
                      </span>
                    )}
                  </span>
                  <i className="bi bi-chevron-right muted" />
                </button>
              ))}
            </>
          )}

          {years.length > 0 && (
            <button
              type="button"
              className="chip-btn book-prompt"
              onClick={() =>
                navigator.clipboard
                  .writeText(recommendPrompt(items ?? []))
                  .then(() => setCopied("Kopiert, jetzt in Claude einfügen"))
                  .catch(() => setCopied("Kopieren hat nicht geklappt"))
              }
            >
              <i className={`bi ${copied ? "bi-clipboard-check" : "bi-clipboard"}`} /> {copied || "Prompt fürs nächste Buch kopieren"}
            </button>
          )}
        </>
      )}

      {peek && (
        <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && setPeek(null)}>
          <div className="rate-sheet" role="dialog" aria-label={peek.title}>
            <button type="button" className="rate-x" aria-label="Schließen" onClick={() => setPeek(null)}>
              <i className="bi bi-x-lg" />
            </button>
            <Cover src={peek.cover} title={peek.title} className="book-cover rate-cover" />
            <div className="hl-who">
              {peek.rating === undefined ? (
                `${peek.name} liest gerade${peek.again ? " noch mal" : ""}`
              ) : (
                <>
                  {peek.name} <Hearts rating={peek.rating} brain={peek.sachbuch} />
                </>
              )}
            </div>
            <div className="rate-title">{peek.title}</div>
            <div className="media-where mono">{peek.author}</div>
            <RatedBy list={ratedBy([{ name: "Du", rated: items ?? [] }], peek)} />
            <div className="rate-actions">
              <button type="button" className="btn" onClick={() => closePeek(peek, false)}>
                Schließen
              </button>
              {!onMyList(peek.title) && (
                <button type="button" className="btn primary" onClick={() => closePeek(peek, true)}>
                  <i className="bi bi-bookmark-plus" /> Merken
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {story && <BuecherRueckblick api={api} y={story} onCrown={crown} onClose={() => setStory(null)} />}

      {rate && (
        <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
          <div className="rate-sheet" role="dialog" aria-label={rate.title}>
            <button type="button" className="rate-x" aria-label="Schließen" onClick={close}>
              <i className="bi bi-x-lg" />
            </button>
            <Cover src={rate.cover} title={rate.title} className="book-cover rate-cover" />
            <div className="rate-title">{rate.title}</div>
            <div className="media-where mono">{rate.status === "merk" ? [rate.author, publishedText(rate.published)].filter(Boolean).join(" · ") : rate.author}</div>
            <RatedBy list={ratedBy(feed, rate)} />
            {rate.status === "gelesen" && (
              <button type="button" className="rate-now" aria-expanded={edit === "rate"} onClick={() => setEdit(edit === "rate" ? null : "rate")}>
                <Hearts rating={rate.rating ?? 0} big brain={rate.sachbuch} />
                <span>{RATING_NAMES[rate.rating ?? 0]}</span>
              </button>
            )}
            {edit === "rate" && rate.status !== "gelesen" && rate.rating != null ? (
              <div className="small muted">
                Bisher <Hearts rating={rate.rating} brain={rate.sachbuch} />. Stimmt das noch?
              </div>
            ) : null}
            {late && coverPick}
            {late && edit === "rate" && (
              <div className="rate-dates">
                <label className="field">
                  <span>Gelesen</span>
                  <select value={late.year} onChange={(e) => setLate({ ...late, year: Number(e.target.value) })}>
                    {Array.from({ length: 40 }, (_, i) => new Date().getFullYear() - i).map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Dauer in Tagen</span>
                  <input type="number" inputMode="numeric" min={1} max={3649} placeholder="optional" value={late.days} onChange={(e) => setLate({ ...late, days: e.target.value })} />
                </label>
              </div>
            )}
            {edit === "rate" && (
              <div className="seg seg-small rate-kind">
                {[false, true].map((sach) => (
                  <button key={String(sach)} type="button" className={!!rate.sachbuch === sach ? "active" : ""} aria-pressed={!!rate.sachbuch === sach} onClick={() => change(rate, { sachbuch: sach }, true)}>
                    {sach ? <Brain /> : <i className="bi bi-heart-fill" />} {sach ? "Sachbuch" : "Roman"}
                  </button>
                ))}
              </div>
            )}
            {edit === "rate" && (
              <div className="rate-grid">
                {[3, 2, 1, 0].map((r) => (
                  <button key={r} type="button" className={`rate-btn${rate.rating === r ? " active" : ""}`} onClick={() => {
                      setEdit(null);
                      const days = Number(late?.days);
                      const extra = late ? { year: late.year, ...(Number.isInteger(days) && days > 0 && days < 3650 ? { days } : {}) } : {};
                      change(rate, { status: "gelesen", rating: r, ...extra }, rate.status === "gelesen");
                    }}>
                    <Hearts rating={r} big brain={rate.sachbuch} />
                    <span>{RATING_NAMES[r]}</span>
                  </button>
                ))}
              </div>
            )}
            {rate.status !== "merk" && (
              <button type="button" className={`read-since rate-pill${edit === "dur" ? " on" : ""}`} aria-expanded={edit === "dur"} onClick={() => setEdit(edit === "dur" ? null : "dur")}>
                {rate.status === "lese" ? (
                  <>
                    <i className="bi bi-hourglass-split" /> {rate.started ? sinceText(rate.started) : "Start eintragen"}
                  </>
                ) : readHours(rate) != null ? (
                  `in ${durationText(readHours(rate) as number).replace("Tage", "Tagen")} gelesen`
                ) : (
                  "Dauer eintragen"
                )}{" "}
                <i className="bi bi-pencil" />
              </button>
            )}
            {rate.status === "gelesen" && (
              <button type="button" className={`read-since rate-pill${edit === "pages" ? " on" : ""}`} aria-expanded={edit === "pages"} onClick={() => setEdit(edit === "pages" ? null : "pages")}>
                {rate.pages ? `${rate.pages.toLocaleString("de-DE")} Seiten` : "Seiten eintragen"} <i className="bi bi-pencil" />
              </button>
            )}
            {edit === "pages" && (
              <div className="rate-dates">
                <label className="field">
                  <span>Seiten</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={9999}
                    defaultValue={rate.pages ?? ""}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isInteger(n) && n > 0 && n < 10000 && n !== rate.pages) change(rate, { pages: n }, true);
                    }}
                  />
                </label>
              </div>
            )}
            {edit === "dur" && (
              <div className="rate-dates">
                <label className="field">
                  <span>Angefangen</span>
                  <input type="datetime-local" value={rate.started?.length === 10 ? `${rate.started}T00:00` : (rate.started ?? "")} onChange={(e) => e.target.value && change(rate, { started: e.target.value }, true)} />
                </label>
                {rate.status === "gelesen" && (
                  <label className="field">
                    <span>Fertig</span>
                    <input type="datetime-local" value={rate.finished ?? ""} onChange={(e) => e.target.value && change(rate, { finished: e.target.value }, true)} />
                  </label>
                )}
              </div>
            )}
            {rate.reads?.length ? (
              <div className="read-list">
                <span className="muted small">Früher gelesen</span>
                {[...rate.reads].reverse().map((r, i) => (
                  <div key={i} className="read-list-row">
                    <span>{r.year ?? "?"}</span>
                    <span>{readHours({ ...rate, ...r }) != null ? `in ${durationText(readHours({ ...rate, ...r }) as number).replace("Tage", "Tagen")}` : "–"}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {rate.status === "gelesen" && edit === null && (
              <div className="rate-actions">
                <button type="button" className="btn primary" onClick={() => readAgain(rate)}>
                  <i className="bi bi-arrow-repeat" /> Noch mal lesen
                </button>
              </div>
            )}
            {rate.status !== "gelesen" && edit !== "rate" && (
              <div className="rate-actions">
                {rate.status === "lese" ? (
                  <>
                    <button type="button" className="btn primary" onClick={() => setEdit("rate")}>
                      <i className="bi bi-check-lg" /> Fertig gelesen
                    </button>
                    <button type="button" className="btn" onClick={() => change(rate, { status: "merk" })}>
                      <i className="bi bi-pause" /> Pause
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn primary" onClick={() => change(rate, { status: "lese" })}>
                    <i className="bi bi-book" /> Lesen
                  </button>
                )}
              </div>
            )}
            {!late && coverPick}
            <div className="rate-links">
              {!covers && (
                <button type="button" onClick={() => findCovers(rate)}>
                  Cover ändern
                </button>
              )}
              <button type="button" className="danger" onClick={() => remove(rate)}>
                Entfernen
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
