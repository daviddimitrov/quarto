import { useEffect, useRef, useState } from "react";

import { errorText, type TodoApi } from "./api";
import { fmtDate, mediaGroups, mediaLabel, mediaWhere, nextSeason, toggledWatched } from "./media";
import type { TodoStore } from "./store";
import type { Media, MediaSearchResult, Season, Suggestion } from "./types";

const MEDIA = "media";
const SUGGEST = "suggestions";
const WATCHED_OPEN = "mediaWatchedOpen";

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

/** Kino & TV: Merkliste mit Verfügbarkeit, Suche über TMDB, Vorschläge. */
export function Kino({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [items, setItems] = useState<Media[] | null>(() => store.cached<Media[]>(MEDIA));
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(() => store.cached<Suggestion[]>(SUGGEST));
  const [suggestState, setSuggestState] = useState<"ok" | "loading" | "error">("ok");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MediaSearchResult[] | "error" | null>(null);
  const [pick, setPick] = useState<SeasonPick | null>(null);
  const [message, setMessage] = useState("");
  const [watchedOpen, setWatchedOpen] = useState(() => store.cached<boolean>(WATCHED_OPEN) === true);
  const searchSeq = useRef(0);

  const keep = (list: Media[]) => {
    setItems(list);
    store.remember(MEDIA, list);
  };
  const keepSuggestions = (list: Suggestion[]) => {
    setSuggestions(list);
    store.remember(SUGGEST, list);
  };

  const loadMedia = () => {
    api
      .media()
      .then(keep)
      .catch(() => undefined);
  };

  const loadSuggestions = (fresh: boolean) => {
    if (fresh || !store.cached<Suggestion[]>(SUGGEST)) setSuggestState("loading");
    api
      .suggestions(fresh)
      .then((list) => {
        keepSuggestions(list);
        setSuggestState("ok");
      })
      .catch(() => setSuggestState((s) => (s === "loading" ? "error" : s)));
  };

  useEffect(() => {
    loadMedia();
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

  const add = (type: "movie" | "tv", tmdbId: number, season?: number) => {
    setQuery("");
    setResults(null);
    setPick(null);
    setMessage("Wird hinzugefügt …");
    api
      .addMedia(type, tmdbId, season)
      .then((m) => {
        keep([...(items ?? []).filter((x) => x.id !== m.id), m]);
        setMessage(`${m.title} hinzugefügt.`);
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

  const toggle = (m: Media) => {
    keep((items ?? []).map((x) => (x.id === m.id ? toggledWatched(x) : x)));
    api.toggleWatched(m.id).catch(() => {
      window.alert("Konnte nicht gespeichert werden.");
      loadMedia();
    });
  };

  const remove = (m: Media) => {
    if (!window.confirm(`${m.title} entfernen?`)) return;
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

  const drop = (s: Suggestion) => keepSuggestions((suggestions ?? []).filter((x) => !(x.type === s.type && x.tmdbId === s.tmdbId)));

  const groups = mediaGroups(items ?? []);
  const preselected = pick?.seasons ? nextSeason(pick.seasons) : null;

  return (
    <section className="media">
      <div className="media-search">
        <div className="quick">
          <i className="bi bi-search" />
          <input
            type="search"
            aria-label="Film oder Serie suchen"
            placeholder="Film oder Serie hinzufügen"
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

      {items?.length === 0 && <div className="empty">Noch nichts eingetragen. Oben nach einem Film oder einer Serie suchen.</div>}
      {groups.map((g) => {
        const collapsed = g.collapsible && !watchedOpen;
        return (
          <section key={g.name} className={`media-group${collapsed ? " collapsed" : ""}`}>
            {g.collapsible ? (
              <button
                type="button"
                className="section-head media-toggle"
                onClick={() => {
                  setWatchedOpen(!watchedOpen);
                  store.remember(WATCHED_OPEN, !watchedOpen);
                }}
              >
                <span>{g.name}</span>
                <span className="mono muted">{g.items.length}</span>
                <span className="rule" />
                <i className="bi bi-chevron-down chevron" />
              </button>
            ) : (
              <div className="section-head static">
                <span>{g.name}</span>
                <span className="mono muted">{g.items.length}</span>
                <span className="rule" />
              </div>
            )}
            {!collapsed && (
              <div className="media-list">
                {g.items.map((m) => (
                  <div key={m.id} className={`media-row${m.watched ? " watched" : ""}`}>
                    <button type="button" className="check" aria-label="Geschaut" onClick={() => toggle(m)}>
                      <i className="bi bi-check" />
                    </button>
                    <Poster src={m.poster} />
                    <div className="media-main">
                      <div className="media-title">
                        {m.title} <span className="muted">{mediaLabel(m)}</span>
                      </div>
                      <div className="media-where mono">{mediaWhere(m)}</div>
                    </div>
                    {m.available && <span className="chip ok">verfügbar</span>}
                    <button type="button" className="more media-delete" aria-label="Entfernen" onClick={() => remove(m)}>
                      <i className="bi bi-x-lg" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      <button type="button" className="ghost-btn" onClick={refresh}>
        <i className="bi bi-arrow-repeat" /> Daten aktualisieren
      </button>
      <p className="small muted media-msg">{message}</p>

      <section className="media-suggest">
        <div className="section-head static">
          <span>Vorschläge</span>
          <span className="rule" />
          <button type="button" className="info-btn" aria-label="Neu berechnen" onClick={() => loadSuggestions(true)}>
            <i className="bi bi-arrow-repeat" />
          </button>
        </div>
        <div className="suggest-grid">
          {suggestState === "loading" && <div className="empty">Vorschläge werden berechnet …</div>}
          {suggestState === "error" && <div className="empty">Vorschläge nicht erreichbar</div>}
          {suggestState === "ok" && suggestions?.length === 0 && (
            <div className="empty">Noch keine Vorschläge. Je mehr auf deiner Liste steht, desto besser werden sie.</div>
          )}
          {suggestState === "ok" &&
            suggestions?.map((s) => (
              <div key={`${s.type}-${s.tmdbId}`} className="suggest-card">
                <Poster src={s.poster} />
                <div className="suggest-body">
                  <div className="media-title">
                    {s.title}{" "}
                    <span className="muted">
                      {s.year || ""} · {s.type === "tv" ? "Serie" : "Film"}
                    </span>
                  </div>
                  <div className="media-where mono">{mediaWhere(s)}</div>
                  <div className="suggest-reason">{s.reason}</div>
                  <div className="suggest-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        drop(s);
                        if (s.type === "tv") window.scrollTo({ top: 0, behavior: "smooth" });
                        choose(s.type, s.tmdbId, s.title);
                      }}
                    >
                      <i className="bi bi-plus-lg" /> Hinzufügen
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        drop(s);
                        api.dismiss(s).catch(() => undefined);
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
    </section>
  );
}
