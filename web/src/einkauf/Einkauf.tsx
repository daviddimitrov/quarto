import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import type { EinkaufApi, Group, ItemInput, ListKind, Staple, State } from "./api";
import { byName, einkaufRoute, formatQty, routeHash, type EinkaufView, type Route } from "./logic";
import { CookView, DinnerView, RecipeEditor } from "./dinner";
import { ItemDialog, QuickAdd } from "./parts";
import "./einkauf.css";

type MenuView = Exclude<EinkaufView, "kochen" | "rezept">;

const VIEWS: { view: MenuView; label: string; icon: string }[] = [
  { view: "liste", label: "Einkaufsliste", icon: "bi-cart3" },
  { view: "dinner", label: "Family Dinner", icon: "bi-egg-fried" },
  { view: "haushalt", label: "Haushalt", icon: "bi-house" },
  { view: "lebensmittel", label: "Lebensmittel", icon: "bi-basket" },
];

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => einkaufRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(einkaufRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

/**
 * Stand vom Server. Jede Änderung liefert den ganzen Stand zurück. Eine ältere Antwort überschreibt nie eine neuere,
 * und beim Zurückkehren in die App wird neu geladen, damit Änderungen aus dem Haushalt ankommen.
 */
function useEinkauf(api: EinkaufApi) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const applied = useRef(0);

  const run = useCallback(async (call: () => Promise<State>) => {
    const mine = ++seq.current;
    try {
      const next = await call();
      if (mine >= applied.current) {
        applied.current = mine;
        setState(next);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void run(api.state);
    const onVisible = () => {
      if (document.visibilityState === "visible") void run(api.state);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [api, run]);

  return { state, error, run, dismiss: () => setError(null) };
}

/** Vorläufige Häkchen, bis die Antwort da ist. */
function useOptimistic() {
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const mark = (key: string, value: boolean) => setMarks((m) => ({ ...m, [key]: value }));
  const clear = (key: string) =>
    setMarks((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== key)));
  return { marks, mark, clear };
}

function GroupRow({ group, done, onCheck, onEdit }: { group: Group; done: boolean; onCheck: () => void; onEdit: () => void }) {
  const qty = formatQty(group.qty, group.unit);
  return (
    <div className={`row item-row${done ? " checked" : ""}`}>
      <button type="button" className="check" aria-label={done ? "Nicht gekauft" : "Gekauft"} onClick={onCheck}>
        <i className="bi bi-check" />
      </button>
      <div className="row-main">
        <button type="button" className="row-line" onClick={onEdit} disabled={!group.editable}>
          <span className="name">
            {group.name}
            {group.origins.length > 0 && <span className="origin">{group.origins.join(", ")}</span>}
          </span>
          {qty && <span className="mono qty">{qty}</span>}
        </button>
      </div>
    </div>
  );
}

function ListView({ state, run, api }: { state: State; run: (call: () => Promise<State>) => Promise<void>; api: EinkaufApi }) {
  const { marks, mark, clear } = useOptimistic();
  const [editing, setEditing] = useState<Group | null>(null);
  const isDone = (g: Group) => marks[g.key] ?? g.done;
  const open = state.list.filter((g) => !isDone(g)).sort(byName);
  const done = state.list.filter(isDone).sort(byName);

  const check = (g: Group) => {
    const next = !isDone(g);
    mark(g.key, next);
    void run(() => api.checkLines(g.ids, next)).finally(() => clear(g.key));
  };

  return (
    <>
      <QuickAdd placeholder="Artikel: 3 Eier, Quark 200 g" suggestions={state.suggestions} onAdd={(item) => void run(() => api.addLine(item))} onAddMany={(items) => void run(() => api.addLines(items))} />
      <div className="list">
        {state.list.length === 0 && <div className="empty">Nichts auf der Liste</div>}
        {open.map((g) => (
          <GroupRow key={g.key} group={g} done={false} onCheck={() => check(g)} onEdit={() => setEditing(g)} />
        ))}
      </div>
      {done.length > 0 && (
        <>
          <div className="section-head">
            <span>Im Wagen</span>
            <span className="mono muted">{done.length}</span>
            <span className="rule" />
          </div>
          <div className="list">
            {done.map((g) => (
              <GroupRow key={g.key} group={g} done onCheck={() => check(g)} onEdit={() => setEditing(g)} />
            ))}
          </div>
          <button type="button" className="btn primary finish" onClick={() => void run(api.finish)}>
            <i className="bi bi-bag-check" />
            Einkauf abschließen
          </button>
        </>
      )}
      {editing && (
        <ItemDialog
          title={editing.name}
          item={editing}
          nameEditable={false}
          suggestions={[]}
          onClose={() => setEditing(null)}
          onSave={(item) => {
            setEditing(null);
            void run(() => api.editLine(editing.ids[0], item.qty, item.unit));
          }}
          onDelete={() => {
            setEditing(null);
            void run(() => api.deleteLine(editing.ids[0]));
          }}
        />
      )}
    </>
  );
}

function StapleView({ kind, state, run, api }: { kind: ListKind; state: State; run: (call: () => Promise<State>) => Promise<void>; api: EinkaufApi }) {
  const { marks, mark, clear } = useOptimistic();
  const [editing, setEditing] = useState<Staple | null>(null);
  const staples = state.staples.filter((s) => s.list === kind).sort(byName);
  const isOpen = (s: Staple) => marks[s.id] ?? s.open;

  const toggle = (s: Staple) => {
    mark(s.id, !isOpen(s));
    void run(() => api.toggleStaple(s.id)).finally(() => clear(s.id));
  };

  return (
    <>
      <p className="hint">Abhaken setzt den Artikel auf die Einkaufsliste. Nach dem Einkauf ist das Häkchen wieder leer.</p>
      <div className="list">
        {staples.length === 0 && <div className="empty">Noch keine Artikel</div>}
        {staples.map((s) => {
          const qty = formatQty(s.qty, s.unit);
          return (
            <div key={s.id} className={`row item-row${isOpen(s) ? " checked staple-on" : ""}`}>
              <button type="button" className="check" aria-label={isOpen(s) ? "Von der Liste nehmen" : "Auf die Liste"} onClick={() => toggle(s)}>
                <i className="bi bi-check" />
              </button>
              <div className="row-main">
                <button type="button" className="row-line" onClick={() => setEditing(s)}>
                  <span className="name">{s.name}</span>
                  {qty && <span className="mono qty">{qty}</span>}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <QuickAdd
        placeholder={kind === "haushalt" ? "Neu: Klopapier 1 Packung" : "Neu: Milch 2 l"}
        suggestions={state.suggestions}
        onAdd={(item: ItemInput) => void run(() => api.addStaple(kind, item))}
        onAddMany={(items) => void run(() => api.addStaples(kind, items))}
      />
      {editing && (
        <ItemDialog
          title="Artikel bearbeiten"
          item={editing}
          nameEditable
          suggestions={state.suggestions}
          onClose={() => setEditing(null)}
          onSave={(item) => {
            setEditing(null);
            void run(() => api.editStaple(editing.id, kind, item));
          }}
          onDelete={() => {
            setEditing(null);
            void run(() => api.deleteStaple(editing.id));
          }}
        />
      )}
    </>
  );
}

function counts(state: State | null): Partial<Record<MenuView, number>> {
  if (!state) return {};
  const openStaples = (kind: ListKind) => state.staples.filter((s) => s.list === kind && s.open).length;
  return {
    liste: state.list.filter((g) => !g.done).length,
    haushalt: openStaples("haushalt"),
    lebensmittel: openStaples("lebensmittel"),
    dinner: state.meals.length,
  };
}

export function Einkauf({ api, nav }: { api: EinkaufApi; nav?: ReactNode }) {
  const route = useRoute();
  const { state, error, run, dismiss } = useEinkauf(api);
  const [menuOpen, setMenuOpen] = useState(false);
  // Kochansicht und Rezept gehören im Menü zu Family Dinner
  const sub = route.view === "kochen" || route.view === "rezept";
  const view = VIEWS.find((v) => v.view === (sub ? "dinner" : route.view)) ?? VIEWS[0];
  const count = counts(state);
  const title = route.view === "rezept" ? (route.id === "neu" ? "Neues Essen" : "Essen bearbeiten") : view.label;
  const headMeta = (): string | null => {
    const n = count[view.view];
    if (!n) return null;
    if (view.view === "liste") return `${n} offen`;
    if (view.view === "dinner") return `${n} geplant`;
    return `${n} auf der Liste`;
  };

  const links = (onClick?: () => void) =>
    VIEWS.map((v) => (
      <a key={v.view} className={`side-link${view.view === v.view ? " active" : ""}`} href={routeHash({ view: v.view })} onClick={onClick}>
        <i className={`bi ${v.icon}`} />
        <span>{v.label}</span>
        <span className="count mono">{count[v.view] || ""}</span>
      </a>
    ));

  return (
    <div className="app einkauf">
      <aside className="sidebar">
        {nav}
        <div className="side-section">Einkauf</div>
        <nav className="side-nav">{links()}</nav>
      </aside>

      <main className="main">
        <div className="content einkauf-content">
          <header className="topbar">
            <button type="button" className={`icon-btn${menuOpen ? " active" : ""}`} onClick={() => setMenuOpen(!menuOpen)} aria-label="Menü" aria-expanded={menuOpen}>
              <i className={`bi ${menuOpen ? "bi-x-lg" : "bi-list"}`} />
            </button>
            <div className="topbar-title">
              <i className={`bi ${view.icon}`} />
              {view.label}
            </div>
          </header>
          {menuOpen && (
            <>
              <button type="button" className="menu-backdrop" aria-label="Menü schließen" onClick={() => setMenuOpen(false)} />
              <nav className="menu">{links(() => setMenuOpen(false))}</nav>
            </>
          )}

          {route.view !== "kochen" && (
            <div className="page-head">
              <h1>{title}</h1>
              {route.view !== "rezept" && headMeta() && <span className="mono muted">{headMeta()}</span>}
            </div>
          )}

          {error && (
            <button type="button" className="banner warn" onClick={dismiss}>
              <i className="bi bi-exclamation-triangle" />
              <span>{error}</span>
            </button>
          )}
          {!state && !error && <div className="loading">Lädt …</div>}
          {state && route.view === "liste" && <ListView state={state} run={run} api={api} />}
          {state && route.view === "dinner" && <DinnerView state={state} run={run} api={api} />}
          {state && route.view === "rezept" && route.id && <RecipeEditor key={route.id} id={route.id} state={state} run={run} api={api} />}
          {state && route.view === "kochen" && route.id && <CookView key={route.id} id={route.id} state={state} run={run} api={api} />}
          {state && (route.view === "haushalt" || route.view === "lebensmittel") && <StapleView key={route.view} kind={route.view} state={state} run={run} api={api} />}
        </div>
      </main>
    </div>
  );
}
