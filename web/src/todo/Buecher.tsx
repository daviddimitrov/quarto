import { useEffect, useRef, useState } from "react";

import { errorText, type TodoApi } from "./api";
import { publishedText, shelves } from "./buecher";
import { fmtDate } from "./media";
import type { TodoStore } from "./store";
import type { Book, BookHit, BookSuggestion } from "./types";
import "./buecher.css";

const BOOKS = "books";
const SUGGEST = "bookSuggestions";

function Cover({ src, className = "book-cover" }: { src?: string | null; className?: string }) {
  return src ? (
    <img className={className} src={src} alt="" loading="lazy" />
  ) : (
    <div className={`${className} empty`}>
      <i className="bi bi-book" />
    </div>
  );
}

/** 1 bis 3 Herzen, 0 = gebrochenes Herz (abgebrochen). */
function Hearts({ rating, big = false }: { rating: number; big?: boolean }) {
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

/** Bücher: Lese ich gerade, Merkliste, Regal nach Herzen, Vorschläge. Suche über Google Books. */
export function Buecher({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [items, setItems] = useState<Book[] | null>(() => store.cached<Book[]>(BOOKS));
  const [suggestions, setSuggestions] = useState<BookSuggestion[] | null>(() => store.cached<BookSuggestion[]>(SUGGEST));
  const [suggestState, setSuggestState] = useState<"ok" | "loading" | "error">("ok");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BookHit[] | "error" | null>(null);
  const [rate, setRate] = useState<Book | null>(null);
  const [message, setMessage] = useState("");
  const searchSeq = useRef(0);

  const keep = (list: Book[]) => {
    setItems(list);
    store.remember(BOOKS, list);
  };
  const keepSuggestions = (list: BookSuggestion[]) => {
    setSuggestions(list);
    store.remember(SUGGEST, list);
  };
  const load = () => {
    api
      .books()
      .then(keep)
      .catch(() => undefined);
  };
  const loadSuggestions = (fresh: boolean) => {
    if (fresh || !store.cached(SUGGEST)) setSuggestState("loading");
    api
      .bookSuggestions(fresh)
      .then((list) => {
        keepSuggestions(list);
        setSuggestState("ok");
      })
      .catch(() => setSuggestState((s) => (s === "loading" ? "error" : s)));
  };

  useEffect(() => {
    load();
    loadSuggestions(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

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

  const change = (b: Book, patch: Pick<Book, "status"> & { rating?: number }) => {
    setRate(null);
    keep((items ?? []).map((x) => (x.id === b.id ? { ...x, ...patch } : x)));
    api
      .updateBook(b.id, patch)
      .then((saved) => keep((store.cached<Book[]>(BOOKS) ?? []).map((x) => (x.id === saved.id ? saved : x))))
      .catch(() => {
        window.alert("Konnte nicht gespeichert werden.");
        load();
      });
  };

  const remove = (b: Book) => {
    if (!window.confirm(`${b.title} entfernen?`)) return;
    setRate(null);
    keep((items ?? []).filter((x) => x.id !== b.id));
    api.deleteBook(b.id).catch(() => {
      window.alert("Konnte nicht entfernt werden.");
      load();
    });
  };

  const drop = (s: BookSuggestion) => keepSuggestions((suggestions ?? []).filter((x) => x.googleId !== s.googleId));

  const reading = (items ?? []).filter((b) => b.status === "lese");
  const wish = (items ?? []).filter((b) => b.status === "merk");

  return (
    <section className="media books">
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
        </div>
        {results && (
          <div className="media-results">
            {results === "error" && <div className="empty">Suche nicht erreichbar</div>}
            {results !== "error" && results.length === 0 && <div className="empty">Nichts gefunden</div>}
            {results !== "error" &&
              results.map((r) => (
                <div key={r.googleId} className="media-result">
                  <Cover src={r.cover} className="media-poster" />
                  <span className="media-result-title">
                    {r.title}
                    <br />
                    <span className="muted small">
                      {r.author}
                      {r.published ? ` · ${r.published.slice(0, 4)}` : ""}
                    </span>
                  </span>
                  <button type="button" className="chip-btn" onClick={() => add(r, "merk")}>
                    Merken
                  </button>
                  <button type="button" className="chip-btn" onClick={() => add(r, "lese")}>
                    Lese ich
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>
      <p className="small muted media-msg">{message}</p>

      {items?.length === 0 && <div className="empty">Noch keine Bücher. Oben nach einem Buch suchen.</div>}

      {reading.length > 0 && (
        <>
          <div className="section-head static">
            <span>Lese ich gerade</span>
            <span className="mono muted">{reading.length}</span>
            <span className="rule" />
          </div>
          {reading.map((b) => (
            <div key={b.id} className="row book-line">
              <button type="button" className="check" aria-label="Fertig gelesen" onClick={() => setRate(b)}>
                <i className="bi bi-check" />
              </button>
              <Cover src={b.cover} />
              <div className="book-line-main">
                <div className="media-title">{b.title}</div>
                <div className="media-where mono">
                  {b.author}
                  {b.started ? ` · seit ${fmtDate(b.started)}` : ""}
                </div>
              </div>
              <button type="button" className="more media-delete" aria-label="Entfernen" onClick={() => remove(b)}>
                <i className="bi bi-x-lg" />
              </button>
            </div>
          ))}
        </>
      )}

      {wish.length > 0 && (
        <>
          <div className="section-head static">
            <span>Merkliste</span>
            <span className="mono muted">{wish.length}</span>
            <span className="rule" />
          </div>
          <div className="book-strip">
            {wish.map((b) => (
              <div key={b.id} className="book-mini">
                <Cover src={b.cover} />
                <div className="media-title">{b.title}</div>
                <div className="media-where mono">{publishedText(b.published) || b.author}</div>
                <div className="book-mini-actions">
                  <button type="button" className="chip-btn" onClick={() => change(b, { status: "lese" })}>
                    Lesen
                  </button>
                  <button type="button" className="more" aria-label="Entfernen" onClick={() => remove(b)}>
                    <i className="bi bi-x-lg" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {shelves(items ?? []).map((s) => (
        <section key={s.name} className="shelf">
          <div className="section-head static">
            <span>{s.name}</span>
            <Hearts rating={s.rating} />
            <span className="mono muted">{s.books.length}</span>
            <span className="rule" />
          </div>
          <div className="shelf-grid">
            {s.books.map((b) => (
              <button key={b.id} type="button" className="shelf-book" onClick={() => setRate(b)}>
                <Cover src={b.cover} />
                <span className="shelf-title">{b.title}</span>
              </button>
            ))}
          </div>
        </section>
      ))}

      <section className="media-suggest">
        <div className="section-head static">
          <span>Vorschläge</span>
          <span className="rule" />
          <button type="button" className="info-btn" aria-label="Neu berechnen" onClick={() => loadSuggestions(true)}>
            <i className="bi bi-arrow-repeat" />
          </button>
        </div>
        {suggestState === "loading" && <div className="empty">Vorschläge werden gesucht …</div>}
        {suggestState === "error" && <div className="empty">Vorschläge nicht erreichbar</div>}
        {suggestState === "ok" && suggestions?.length === 0 && (
          <div className="empty">Noch keine Vorschläge. Je mehr Bücher mit Herzen, desto besser werden sie.</div>
        )}
        <div className="book-strip">
          {suggestState === "ok" &&
            suggestions?.map((s) => (
              <div key={s.googleId} className="suggest-card">
                <Cover src={s.cover} className="media-poster" />
                <div className="suggest-body">
                  <div className="media-title">{s.title}</div>
                  <div className="media-where mono">
                    {s.author}
                    {s.published ? ` · ${publishedText(s.published)}` : ""}
                  </div>
                  <div className="suggest-reason">{s.reason}</div>
                  <div className="suggest-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        drop(s);
                        add(s, "merk");
                      }}
                    >
                      <i className="bi bi-plus-lg" /> Merken
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        drop(s);
                        api.dismissBook(s.googleId).catch(() => undefined);
                      }}
                    >
                      Nicht interessiert
                    </button>
                  </div>
                </div>
              </div>
            ))}
        </div>
      </section>

      {rate && (
        <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && setRate(null)}>
          <div className="rate-sheet" role="dialog" aria-label={`${rate.title} bewerten`}>
            <Cover src={rate.cover} className="rate-cover" />
            <div className="rate-title">Wie fandest du {rate.title}?</div>
            <div className="rate-grid">
              {[3, 2, 1, 0].map((r) => (
                <button key={r} type="button" className={`rate-btn${rate.status === "gelesen" && rate.rating === r ? " active" : ""}`} onClick={() => change(rate, { status: "gelesen", rating: r })}>
                  <Hearts rating={r} big />
                  <span>{["abgebrochen", "Okay", "Gut", "Liebling"][r]}</span>
                </button>
              ))}
            </div>
            <div className="rate-actions">
              <button type="button" className="btn" onClick={() => setRate(null)}>
                {rate.status === "gelesen" ? "Schließen" : "Später bewerten"}
              </button>
              {rate.status === "gelesen" && (
                <button type="button" className="btn danger" onClick={() => remove(rate)}>
                  Entfernen
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
