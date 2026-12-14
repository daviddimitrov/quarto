import { useEffect, useRef, useState } from "react";

import { Hearts } from "./Buecher";
import { Rueckblick, type Step } from "./BuecherRueckblick";
import { reviewYear } from "./buecher";
import { errorText, type TodoApi } from "./api";
import { fmtDate, mediaGroups, mediaLabel, mediaShelves, mediaWhere, mediaYears, nextSeason, toRate, toggledWatched, type MediaYear } from "./media";
import type { TodoStore } from "./store";
import type { Media, MediaSearchResult, Season } from "./types";
import "./buecher.css";
import "./kino.css";

const MEDIA = "media";
const TAB = "mediaTab";

const STEPS: Step[] = [
  { rating: 0, one: "Mal abgebrochen", many: "Mal abgebrochen" },
  { rating: 1, one: "Titel mit einem Herz", many: "Titel mit einem Herz" },
  { rating: 2, one: "Titel mit zwei Herzen", many: "Titel mit zwei Herzen" },
  { rating: 3, one: "Highlight mit drei Herzen", many: "Highlights mit drei Herzen" },
];

function Poster({ src, className = "media-poster" }: { src?: string | null; className?: string }) {
  return src ? (
    <img className={className} src={src} alt="" loading="lazy" />
  ) : (
    <div className={`${className} empty`}>
      <i className="bi bi-film" />
    </div>
  );
}

type SeasonPick = { tmdbId: number; title: string; seasons: Season[] | null; error?: boolean };

/** Kino & TV: eigene Liste und gemeinsame Liste, Herzen mit Schaujahr, Jahresrückblick. Suche über TMDB. */
export function Kino({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [items, setItems] = useState<Media[] | null>(() => store.cached<Media[]>(MEDIA));
  const [shared, setShared] = useState(() => store.cached<boolean>(TAB) !== false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MediaSearchResult[] | "error" | null>(null);
  const [pick, setPick] = useState<SeasonPick | null>(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState<Media | null>(null);
  const [rateYear, setRateYear] = useState(new Date().getFullYear());
  const [year, setYear] = useState<number | null>(null);
  const [story, setStory] = useState<MediaYear | null>(null);
  const searchSeq = useRef(0);

  const keep = (list: Media[]) => {
    setItems(list);
    store.remember(MEDIA, list);
  };
  const replace = (m: Media) => keep((store.cached<Media[]>(MEDIA) ?? items ?? []).map((x) => (x.id === m.id ? m : x)));

  const loadMedia = () => {
    api
      .media()
      .then(keep)
      .catch(() => undefined);
  };

  useEffect(() => {
    loadMedia();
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
        .searchMedia(q)
        .then((r) => {
          if (seq === searchSeq.current) setResults(r);
        })
        .catch(() => {
          if (seq === searchSeq.current) setResults("error");
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [api, query]);

  const switchTab = (s: boolean) => {
    setShared(s);
    store.remember(TAB, s);
  };

  const add = (type: "movie" | "tv", tmdbId: number, season?: number) => {
    setQuery("");
    setResults(null);
    setPick(null);
    setMessage("Wird hinzugefügt …");
    api
      .addMedia(type, tmdbId, season, shared)
      .then((m) => {
        keep([...(items ?? []).filter((x) => x.id !== m.id), m]);
        setMessage(`${m.title} ${shared ? "steht auf der gemeinsamen Liste" : "steht auf deiner Liste"}.`);
      })
      .catch((e: unknown) => setMessage(errorText(e, "Hinzufügen hat nicht geklappt.")));
  };

  // Bei Serien erst die Staffel wählen
  const chooseSeason = (tmdbId: number, title: string) => {
    setResults(null);
    setPick({ tmdbId, title, seasons: null });
    api
      .seasons(tmdbId)
      .then((seasons) => setPick((p) => (p?.tmdbId === tmdbId ? { ...p, seasons } : p)))
      .catch(() => setPick((p) => (p?.tmdbId === tmdbId ? { ...p, error: true } : p)));
  };

  const choose = (type: "movie" | "tv", tmdbId: number, title: string) => {
    if (type === "tv") chooseSeason(tmdbId, title);
    else add("movie", tmdbId);
  };

  const failed = () => {
    window.alert("Konnte nicht gespeichert werden.");
    loadMedia();
  };

  // Abhaken (oder zurück auf die Liste); danach gleich bewerten
  const toggle = (m: Media) => {
    const next = toggledWatched(m);
    replace(next);
    api.toggleWatched(m.id).catch(failed);
    showSheet(next.watched ? next : null);
  };

  const showSheet = (m: Media | null) => {
    setOpen(m);
    setRateYear(m?.year ?? new Date().getFullYear());
  };

  const save = (m: Media, patch: { rating?: number | null; year?: number; shared?: boolean }) => {
    showSheet(null);
    replace({ ...m, ...patch, watched: m.watched || "rating" in patch });
    api.updateMedia(m.id, patch).then(replace).catch(failed);
  };

  const remove = (m: Media) => {
    if (!window.confirm(`${m.title} entfernen?`)) return;
    showSheet(null);
    keep((items ?? []).filter((x) => x.id !== m.id));
    api.deleteMedia(m.id).catch(() => {
      window.alert("Konnte nicht entfernt werden.");
      loadMedia();
    });
  };

  const refresh = () => {
    setMessage("Daten werden bei TMDB abgefragt …");
    api
      .refreshMedia()
      .then((r) => {
        keep(r.items);
        setMessage(r.changes.length ? `Geändert: ${r.changes.map((c) => c.title + (c.season ? ` S${c.season}` : "")).join(", ")}` : "Alles aktuell.");
      })
      .catch(() => setMessage("Aktualisieren hat nicht geklappt."));
  };

  const all = items ?? [];
  const open_ = (s: boolean) => all.filter((m) => !m.watched && !!m.shared === s).length;
  const groups = mediaGroups(all.filter((m) => !!m.shared === shared));
  const rate = toRate(all);
  const years = mediaYears(all);
  const shown = years.find((y) => y.year === year);
  const januar = years.find((y) => y.year === reviewYear());
  const preselected = pick?.seasons ? nextSeason(pick.seasons) : null;

  const tile = (m: Media, onClick: () => void, sub: string) => (
    <button key={m.id} type="button" className="shelf-book kino-tile" onClick={onClick}>
      <Poster src={m.poster} className="book-cover" />
      {m.available && <span className="kino-pill">{m.providers?.[0] ?? "verfügbar"}</span>}
      {m.watched && m.shared && (
        <span className="kino-together" aria-label="gemeinsam">
          <i className="bi bi-people-fill" />
        </span>
      )}
      <span className="shelf-title">{m.title}</span>
      <span className="kino-sub mono">{sub}</span>
    </button>
  );

  return (
    <section className="media books kino">
      {shown ? (
        <>
          <div className="br-head">
            <button type="button" className="chip-btn" onClick={() => setYear(null)}>
              <i className="bi bi-chevron-left" /> Kino & TV
            </button>
            {shown.year < new Date().getFullYear() && (
              <button type="button" className="chip-btn br-chip" onClick={() => setStory(shown)}>
                <i className="bi bi-stars" /> Jahresrückblick
              </button>
            )}
          </div>
          <div className="br-year">{shown.year}</div>
          {mediaShelves(shown.items).map((s) => (
            <section key={s.name} className="shelf">
              <div className="section-head static">
                <span>{s.name}</span>
                {s.rating != null && <Hearts rating={s.rating} />}
                <span className="mono muted">{s.items.length}</span>
                <span className="rule" />
              </div>
              <div className="shelf-grid">{s.items.map((m) => tile(m, () => showSheet(m), mediaLabel(m)))}</div>
            </section>
          ))}
        </>
      ) : (
        <>
          <div className="seg seg-small kino-seg">
            <button type="button" className={shared ? "active" : ""} onClick={() => switchTab(true)}>
              <i className="bi bi-people-fill" /> Gemeinsam {open_(true)}
            </button>
            <button type="button" className={shared ? "" : "active"} onClick={() => switchTab(false)}>
              <i className="bi bi-person-fill" /> Meine {open_(false)}
            </button>
          </div>

          <div className="media-search">
            <div className="quick">
              <i className="bi bi-search" />
              <input
                type="search"
                aria-label="Film oder Serie suchen"
                placeholder={shared ? "Gemeinsam vormerken" : "Für mich vormerken"}
                autoComplete="off"
                enterKeyHint="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPick(null);
                }}
              />
            </div>
            {results && (
              <div className="media-results">
                {results === "error" && <div className="empty">Suche nicht erreichbar</div>}
                {results !== "error" && results.length === 0 && <div className="empty">Nichts gefunden</div>}
                {results !== "error" &&
                  results.map((r) => (
                    <button key={`${r.type}-${r.tmdbId}`} type="button" className="media-result" onClick={() => choose(r.type, r.tmdbId, r.title)}>
                      <Poster src={r.poster} />
                      <span className="media-result-title">{r.title}</span>
                      <span className="mono muted">
                        {r.year || ""} · {r.type === "tv" ? "Serie" : "Film"}
                      </span>
                    </button>
                  ))}
              </div>
            )}
            {pick && (
              <div className="media-seasons">
                {pick.error && <div className="empty">Staffeln nicht erreichbar</div>}
                {!pick.error && !pick.seasons && <div className="empty">Staffeln werden geladen …</div>}
                {pick.seasons && (
                  <>
                    <div className="small muted">{pick.title}: welche Staffel?</div>
                    <div className="chips">
                      {pick.seasons.map((s) => (
                        <button
                          key={s.season}
                          type="button"
                          className={`chip-btn${s.season === preselected ? " suggested" : ""}`}
                          onClick={() => add("tv", pick.tmdbId, s.season)}
                        >
                          Staffel {s.season}
                          <span className="mono muted">{s.airDate ? fmtDate(s.airDate, true) : s.announced ? "angekündigt" : "offen"}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          <p className="small muted media-msg">{message}</p>

          {januar && (
            <button type="button" className="chip-btn br-chip br-januar" onClick={() => setStory(januar)}>
              <i className="bi bi-stars" /> Jahresrückblick {januar.year}
            </button>
          )}

          {rate.length > 0 && (
            <>
              <div className="section-head static">
                <span>Noch bewerten</span>
                <span className="mono muted">{rate.length}</span>
                <span className="rule" />
              </div>
              {rate.map((m) => (
                <div key={m.id} className="row book-line">
                  <Poster src={m.poster} className="book-cover" />
                  <div className="book-line-main">
                    <div className="media-title">
                      {m.title} <span className="muted">{mediaLabel(m)}</span>
                    </div>
                    <div className="media-where mono">
                      {m.shared ? "gemeinsam geschaut" : "geschaut"}
                      {m.others?.length ? ` · ${m.others.map((o) => o.name).join(", ")} hat bewertet` : ""}
                    </div>
                  </div>
                  <button type="button" className="chip-btn br-chip" onClick={() => showSheet(m)}>
                    Bewerten
                  </button>
                </div>
              ))}
            </>
          )}

          {items?.length === 0 && <div className="empty">Noch nichts eingetragen. Oben nach einem Film oder einer Serie suchen.</div>}
          {groups.map((g) => (
            <section key={g.name} className="media-group">
              <div className="section-head static">
                <span>{g.name}</span>
                <span className="mono muted">{g.items.length}</span>
                <span className="rule" />
              </div>
              <div className="shelf-grid">{g.items.map((m) => tile(m, () => showSheet(m), m.available ? mediaLabel(m) : `${mediaLabel(m)} · ${mediaWhere(m)}`))}</div>
            </section>
          ))}

          {years.length > 0 && (
            <>
              <div className="section-head static">
                <span>Geschaut</span>
                <span className="rule" />
              </div>
              {years.map((y) => (
                <button
                  key={y.year}
                  type="button"
                  className="row br-row"
                  onClick={() => {
                    setYear(y.year);
                    window.scrollTo(0, 0);
                  }}
                >
                  <span className="br-row-year">{y.year}</span>
                  <span className="br-row-stats">
                    <span>
                      <b>{y.movies}</b> {y.movies === 1 ? "Film" : "Filme"}
                    </span>
                    <span>
                      <b>{y.seasons}</b> {y.seasons === 1 ? "Staffel" : "Staffeln"}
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

          <button type="button" className="ghost-btn" onClick={refresh}>
            <i className="bi bi-arrow-repeat" /> Daten aktualisieren
          </button>
        </>
      )}

      {story && (
        <Rueckblick
          label={`Kinojahr ${story.year}`}
          intro={
            <>
              <div className="br-s-eyebrow">Dein Kinojahr {story.year}</div>
              <div className="kino-count">
                <div>
                  <div className="br-s-num">{story.movies}</div>
                  <div className="br-s-label">{story.movies === 1 ? "Film" : "Filme"}</div>
                </div>
                <div>
                  <div className="br-s-num">{story.seasons}</div>
                  <div className="br-s-label">{story.seasons === 1 ? "Staffel" : "Staffeln"}</div>
                </div>
              </div>
              <div className="small kino-count-note">
                <i className="bi bi-people-fill" /> {story.items.filter((m) => m.shared && m.rating !== 0).length} davon gemeinsam
              </div>
            </>
          }
          entries={story.items.map((m) => ({ id: m.id, cover: m.poster, rating: m.rating }))}
          steps={STEPS}
          onClose={() => setStory(null)}
        />
      )}

      {open && (
        <div className="rate-backdrop" onClick={(e) => e.target === e.currentTarget && showSheet(null)}>
          <div className="rate-sheet" role="dialog" aria-label={open.title}>
            <Poster src={open.poster} className="book-cover rate-cover" />
            {open.watched ? (
              <>
                <div className="rate-title">Wie fandest du {open.title}?</div>
                <div className="rate-grid">
                  {[3, 2, 1, 0].map((r) => (
                    <button key={r} type="button" className={`rate-btn${open.rating === r ? " active" : ""}`} onClick={() => save(open, { rating: r, year: rateYear })}>
                      <Hearts rating={r} big />
                      <span>{["abgebrochen", "Okay", "Gut", "Liebling"][r]}</span>
                    </button>
                  ))}
                </div>
                <div className="kino-year-pick">
                  <span className="muted small">Geschaut</span>
                  <button type="button" className="chip-btn" aria-label="Jahr früher" onClick={() => setRateYear(rateYear - 1)}>
                    ‹
                  </button>
                  <b>{rateYear}</b>
                  <button type="button" className="chip-btn" aria-label="Jahr später" disabled={rateYear >= new Date().getFullYear()} onClick={() => setRateYear(rateYear + 1)}>
                    ›
                  </button>
                </div>
                {open.others?.map((o) => (
                  <div key={o.name} className="kino-other">
                    <span className="muted small">{o.name}</span> <Hearts rating={o.rating} />
                  </div>
                ))}
                <div className="rate-actions">
                  {open.rating != null && rateYear !== open.year && (
                    <button type="button" className="btn" onClick={() => save(open, { rating: open.rating, year: rateYear })}>
                      Jahr speichern
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => showSheet(null)}>
                    {open.rating == null ? "Später bewerten" : "Schließen"}
                  </button>
                  <button type="button" className="btn" onClick={() => toggle(open)}>
                    Zurück auf die Liste
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="rate-title">{open.title}</div>
                <div className="small muted">
                  {mediaLabel(open)} · {mediaWhere(open)}
                </div>
                <div className="rate-actions">
                  <button type="button" className="btn primary" onClick={() => toggle(open)}>
                    <i className="bi bi-check-lg" /> Geschaut
                  </button>
                  <button type="button" className="btn" onClick={() => save(open, { shared: !open.shared })}>
                    {open.shared ? "Nur auf meine Liste" : "Zur gemeinsamen Liste"}
                  </button>
                  <button type="button" className="btn danger" onClick={() => remove(open)}>
                    Entfernen
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
