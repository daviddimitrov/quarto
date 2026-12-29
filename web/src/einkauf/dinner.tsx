import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ApiError, OfflineError, type EinkaufApi, type ImportResult, type Recipe, type RecipeDraft, type State } from "./api";
import { shrinkImage } from "./foto";
import { GroupLogo } from "./icons";
import { newId } from "./offline";
import { byName, cookedAgo, cleanUrl, groupRecipes, emptyIngredient, formatQty, ingredientForms, nextSwipe, plannedCount, recipeFromForm, routeHash, stepsText, norm, storesFor, UNITS, urlHost, type IngredientForm } from "./logic";
import { NameField, StoreCards, type StoreCard } from "./parts";

type Run = (call: () => Promise<State>) => Promise<void>;

const go = (hash: string) => {
  window.location.hash = hash;
};

type Tab = "woche" | "geplant" | "alle";
// Zurück aus Kochansicht oder Bearbeiten landet man wieder im selben Reiter
let lastTab: Tab | null = null;

/** Drei Reiter: Diese Woche (Zutaten eingekauft, Kochtopf öffnet die Kochansicht), Geplant (Zutaten noch auf der Liste) und alle Essen. */
export function DinnerView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  const [marks, setMarks] = useState<Record<string, number>>({});
  const bought = plannedCount(state.meals.filter((m) => m.bought));
  const planned = { ...plannedCount(state.meals.filter((m) => !m.bought)), ...marks };
  const recipes = [...state.recipes].sort(byName);
  const week = recipes.filter((r) => bought[r.id]);
  const plan = recipes.filter((r) => planned[r.id]);
  const groups = groupRecipes(recipes, state.dinnerGroups ?? []);
  const [tab, setTab] = useState<Tab>(() => lastTab ?? (week.length ? "woche" : plan.length ? "geplant" : "alle"));
  const [group, setGroup] = useState<string | null>(null);

  // Bis der Server antwortet, sind die Knöpfe des Essens gesperrt: sonst nähme schnelles Tippen dasselbe Essen zweimal heraus
  const change = (r: Recipe, by: 1 | -1, call: () => Promise<State>) => {
    setMarks((m) => ({ ...m, [r.id]: (planned[r.id] ?? 0) + by }));
    void run(call).finally(() => setMarks((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== r.id))));
  };
  const more = (r: Recipe) => change(r, 1, () => api.activateMeal(r.id));
  const less = (r: Recipe) => {
    // Das zuletzt geplante wieder herausnehmen
    const meal = [...state.meals].reverse().find((m) => m.recipe === r.id && !m.bought);
    if (meal) change(r, -1, () => api.deactivateMeal(meal.id));
  };

  const tabs: [Tab, string][] = [
    ["woche", `Diese Woche${week.length ? ` ${week.length}` : ""}`],
    ["geplant", `Geplant${plan.length ? ` ${plan.length}` : ""}`],
    ["alle", "Alle Essen"],
  ];

  return (
    <>
      <div className="seg seg-small dinner-tabs" role="tablist" aria-label="Family Dinner">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => {
              lastTab = id;
              setTab(id);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "woche" &&
        (week.length === 0 ? (
          <div className="empty">Noch nichts eingekauft. Geplante Essen stehen nach „Einkauf abschließen“ hier.</div>
        ) : (
          <div className="dinner-box">
            {week.map((r) => (
              <div key={r.id} className="dinner-line">
                <span className="name">{r.name}</span>
                {bought[r.id] > 1 && <span className="mono">{bought[r.id]}×</span>}
                <a className="dinner-btn dinner-cook" aria-label={`${r.name} kochen`} href={routeHash({ view: "kochen", id: r.id })}>
                  <GroupLogo id="curry" />
                </a>
              </div>
            ))}
          </div>
        ))}

      {tab === "geplant" &&
        (plan.length === 0 ? (
          <div className="empty">Nichts geplant. Das Plus unter „Alle Essen“ plant ein Essen ein, die Zutaten landen auf der Einkaufsliste.</div>
        ) : (
          <div className="dinner-box">
            {plan.map((r) => (
              <div key={r.id} className="dinner-line">
                <span className="name">{r.name}</span>
                <span className="dinner-count">
                  <button type="button" className="dinner-btn" aria-label={planned[r.id] > 1 ? `${r.name} einmal weniger` : `${r.name} nicht mehr einplanen`} disabled={r.id in marks} onClick={() => less(r)}>
                    <i className={`bi ${planned[r.id] > 1 ? "bi-dash-lg" : "bi-x-lg"}`} />
                  </button>
                  <span className="mono">{planned[r.id]}</span>
                  <button type="button" className="dinner-btn" aria-label={`${r.name} noch einmal einplanen`} disabled={r.id in marks} onClick={() => more(r)}>
                    <i className="bi bi-plus-lg" />
                  </button>
                </span>
              </div>
            ))}
          </div>
        ))}

      {tab === "alle" && (
        <>
          <a className="quick" href={routeHash({ view: "rezept", id: "neu" })}>
            <i className="bi bi-plus-lg" />
            <span>Neues Essen</span>
          </a>
          <div className="dinner-add">
            <a className="btn wide" href={routeHash({ view: "swipe" })}>
              <i className="bi bi-shuffle" />
              Was essen wir?
            </a>
          </div>
          {recipes.length === 0 && <div className="empty">Noch keine Essen</div>}
          {groups.length > 1 && (
            <div className="dinner-filter" role="group" aria-label="Kategorie">
              <button type="button" aria-pressed={group === null} onClick={() => setGroup(null)}>
                Alle
              </button>
              {groups.map((g) => (
                <button key={g.id} type="button" aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>
                  <GroupLogo id={g.id} />
                  {g.name}
                </button>
              ))}
            </div>
          )}
          {recipes.length > 0 && (
            <div className="dinner-box">
              {(groups.find((g) => g.id === group)?.recipes ?? recipes).map((r) => (
                <div key={r.id} className="dinner-line">
                  <a className="name" aria-label={`${r.name} bearbeiten`} href={routeHash({ view: "rezept", id: r.id })}>
                    {r.name}
                  </a>
                  <span className="dinner-marks">
                    {bought[r.id] > 0 && <span className="dinner-mark">Diese Woche</span>}
                    {planned[r.id] > 0 && <span className="dinner-mark planned">Geplant</span>}
                  </span>
                  {!planned[r.id] && (
                    <button type="button" className="dinner-btn" aria-label={`${r.name} einplanen`} disabled={r.id in marks} onClick={() => more(r)}>
                      <i className="bi bi-plus-lg" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

/** Essen-Swipe: zufälliges Essen, rechts plant es ein (wie Abhaken in Family Dinner), links überspringt es für diese Runde. */
export function SwipeView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const [liked, setLiked] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [dx, setDx] = useState(0);
  const start = useRef<number | null>(null);
  const planned = plannedCount(state.meals);
  for (const id of liked) planned[id] ??= 1; // eingeplant, Server hat noch nicht geantwortet
  const card = state.recipes.find((r) => r.id === current && !planned[r.id] && !skipped.includes(r.id)) ?? null;
  const next = card ?? nextSwipe(state.recipes, planned, skipped);
  if ((next?.id ?? null) !== current) setCurrent(next?.id ?? null);
  const week = state.meals.length + liked.filter((id) => !state.meals.some((m) => m.recipe === id)).length;
  const group = state.dinnerGroups?.find((g) => g.id === next?.group);

  const decide = (yes: boolean) => {
    if (!next) return;
    setDx(0);
    start.current = null;
    if (yes) {
      setLiked((l) => [...l, next.id]);
      void run(() => api.activateMeal(next.id)).finally(() => setLiked((l) => l.filter((id) => id !== next.id)));
    } else setSkipped((s) => [...s, next.id]);
  };
  const release = () => {
    if (Math.abs(dx) > 90) decide(dx > 0);
    else setDx(0);
    start.current = null;
  };

  return (
    <div className="swipe">
      <div className="swipe-count" aria-label={`${week} Essen eingeplant`}>
        <i className="bi bi-egg-fried" /> {week} eingeplant
      </div>
      {next ? (
        <>
          <div
            className={`swipe-card${dx > 40 ? " yes" : dx < -40 ? " no" : ""}`}
            style={{ transform: `translateX(${dx}px) rotate(${dx / 20}deg)`, transition: start.current === null ? "transform .2s" : "none" }}
            onPointerDown={(e) => {
              start.current = e.clientX;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => start.current !== null && setDx(e.clientX - start.current)}
            onPointerUp={release}
            onPointerCancel={() => {
              start.current = null;
              setDx(0);
            }}
          >
            <span className="swipe-edge no">
              <i className="bi bi-arrow-left" /> <b>Heute nicht</b>
            </span>
            <span className="swipe-edge yes">
              <i className="bi bi-arrow-right" /> <b>Einplanen</b>
            </span>
            <GroupLogo id={group?.id ?? "sonstiges"} />
            {group && <span className="swipe-group">{group.name}</span>}
            <h2>{next.name}</h2>
            <p className="swipe-last">
              <i className="bi bi-arrow-repeat" /> {cookedAgo(next.cooked)}
            </p>
          </div>
        </>
      ) : (
        <div className="empty">
          {state.recipes.length ? `Alle Essen durch. ${week} eingeplant.` : "Noch keine Essen"}
          {skipped.length > 0 && (
            <button type="button" className="ghost-btn" onClick={() => setSkipped([])}>
              <i className="bi bi-arrow-counterclockwise" />
              Übersprungene nochmal zeigen
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function IngredientRow({
  row,
  suggestions,
  onChange,
  onRemove,
  autoFocus,
}: {
  row: IngredientForm;
  suggestions: State["suggestions"];
  onChange: (row: IngredientForm) => void;
  onRemove: () => void;
  autoFocus: boolean;
}) {
  return (
    <div className="ing-row">
      <NameField
        label="Zutat"
        placeholder="Zutat"
        autoFocus={autoFocus}
        value={row.name}
        suggestions={suggestions}
        onChange={(name) => onChange({ ...row, name })}
        onPick={(s) => onChange({ ...row, name: s.name, unit: row.unit || s.unit })}
      />
      <input className="inline-input ing-qty" aria-label="Menge" placeholder="Menge" inputMode="decimal" value={row.qty} onChange={(e) => onChange({ ...row, qty: e.target.value })} />
      <select className="inline-input ing-unit" aria-label="Einheit" value={row.unit} onChange={(e) => onChange({ ...row, unit: e.target.value })}>
        <option value="">–</option>
        {UNITS.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={`icon-btn small pantry${row.pantry ? " active" : ""}`}
        aria-label="Hab ich meist da"
        aria-pressed={row.pantry}
        title="Hab ich meist da: kommt nicht auf die Einkaufsliste"
        onClick={() => onChange({ ...row, pantry: !row.pantry })}
      >
        <i className={`bi ${row.pantry ? "bi-house-check-fill" : "bi-house"}`} />
      </button>
      <button type="button" className="icon-btn small" aria-label="Zutat entfernen" onClick={onRemove}>
        <i className="bi bi-x-lg" />
      </button>
    </div>
  );
}

/** Rezept anlegen oder bearbeiten: Name und Zutaten mit Menge, Einheit und „hab ich meist da“. Mit `draft` als Vorschau eines Imports. */
export function RecipeEditor({ id, state, run, api, draft, onBack }: { id: string; state: State; run: Run; api: EinkaufApi; draft?: RecipeDraft; onBack?: () => void }) {
  const existing = state.recipes.find((r) => r.id === id);
  const start = existing ?? draft;
  const [name, setName] = useState(start?.name ?? "");
  const [link, setLink] = useState(start?.url ?? "");
  const [steps, setSteps] = useState(stepsText(start?.steps));
  const [group, setGroup] = useState(existing?.group ?? "");
  const [noSwipe, setNoSwipe] = useState(existing?.noSwipe ?? false);
  const [rows, setRows] = useState<IngredientForm[]>(() => (start?.ingredients.length ? ingredientForms(start.ingredients) : [emptyIngredient()]));
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Fest pro Formular: tippt man zweimal auf Speichern, legt der Server das Rezept trotzdem nur einmal an
  const [newRecipeId] = useState(newId);
  const [saving, setSaving] = useState(false);
  // Neue Zutaten ohne Laden, vor dem Speichern Karte für Karte abgefragt
  const [asking, setAsking] = useState<StoreCard[] | null>(null);
  // Aus der langen Liste kommt man sonst mitten im Formular heraus
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  if (id !== "neu" && !existing) return <div className="empty">Essen nicht gefunden</div>;

  // Zutaten, die schon im Rezept standen, halten eine kleine Änderung nicht auf. Sie warten unter „Läden“.
  const settled = new Set(existing?.ingredients.map((i) => norm(i.name)));
  const missing = new Map(
    rows
      .filter((r) => r.name.trim() && !settled.has(norm(r.name)) && !storesFor(r.name, state.suggestions).length)
      .map((r) => [norm(r.name), { name: r.name.trim(), note: [r.qty, r.unit].filter(Boolean).join(" ") || "Neue Zutat" }]),
  );

  const saveLabel = missing.size ? `Weiter: ${missing.size} ${missing.size === 1 ? "neue Zutat" : "neue Zutaten"}` : "Speichern";

  const save = (itemStores: { name: string; stores: string[] }[] = []) => {
    const recipe = recipeFromForm(name, rows, link, steps, group, noSwipe);
    if (typeof recipe === "string") {
      setProblem(recipe);
      return;
    }
    if (saving) return;
    setProblem(null);
    if (missing.size && !itemStores.length) {
      setAsking([...missing.values()]);
      return;
    }
    setSaving(true);
    const saveRecipe = () => (existing ? api.editRecipe(existing.id, recipe) : api.addRecipe(recipe, newRecipeId));
    void run(async () => {
      if (itemStores.length) await api.saveItemStores(itemStores);
      return saveRecipe();
    })
      .then(() => go(routeHash({ view: "dinner" })))
      .finally(() => setSaving(false));
  };
  const add = () => {
    const row = emptyIngredient();
    setRows([...rows, row]);
    setFocusKey(row.key);
  };

  if (asking)
    return (
      <StoreCards
        cards={asking}
        stores={state.stores ?? []}
        finish="Speichern"
        cancel="Zurück zum Rezept"
        onNewStore={(store) => void run(() => api.saveStore(store))}
        onFinish={save}
        onCancel={() => setAsking(null)}
      />
    );

  return (
    <form
      className="recipe-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {id === "neu" && !draft && (
        <a className="btn import-btn" href={routeHash({ view: "rezept", id: "import" })}>
          <i className="bi bi-magic" />
          Rezept importieren
        </a>
      )}
      <label className="field">
        <span>Name</span>
        <input value={name} placeholder="Lasagne" autoCapitalize="sentences" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Kategorie</span>
        <select value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">Sonstiges</option>
          {(state.dinnerGroups ?? [])
            .filter((g) => g.id !== "sonstiges")
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
        </select>
      </label>
      <label className="field">
        <span>Link zum Originalrezept</span>
        <input
          inputMode="url"
          value={link}
          placeholder="https://www.chefkoch.de/rezepte/…"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setLink(e.target.value)}
        />
      </label>
      <div className="section-head">
        <span>Zutaten</span>
        <span className="mono muted">{rows.filter((r) => r.name.trim()).length || ""}</span>
        <span className="rule" />
      </div>
      <div className="ing-list">
        {rows.map((row) => (
          <IngredientRow
            key={row.key}
            row={row}
            autoFocus={row.key === focusKey}
            suggestions={state.suggestions}
            onChange={(next) => setRows(rows.map((r) => (r.key === row.key ? next : r)))}
            onRemove={() => setRows(rows.filter((r) => r.key !== row.key))}
          />
        ))}
      </div>
      <button type="button" className="ghost-btn" onClick={add}>
        <i className="bi bi-plus-lg" />
        Zutat
      </button>
      <p className="hint">
        <i className="bi bi-house-check-fill pantry-hint" /> heißt „hab ich meist da“: steht in der Kochansicht, kommt aber nicht auf die Einkaufsliste.
      </p>
      <label className="field steps-field">
        <span>Zubereitung, ein Schritt pro Zeile (optional)</span>
        <textarea value={steps} rows={Math.min(12, Math.max(3, steps.split("\n").length + 1))} placeholder="Zwiebeln anbraten" onChange={(e) => setSteps(e.target.value)} />
      </label>
      <label className="recipe-check">
        <input type="checkbox" checked={noSwipe} onChange={(e) => setNoSwipe(e.target.checked)} />
        Nicht in „Was essen wir?“ zeigen (z. B. Plätzchen)
      </label>
      {problem && <p className="error">{problem}</p>}
      <div className="actions recipe-actions">
        {existing && (
          <button
            type="button"
            className="btn danger"
            style={{ marginRight: "auto" }}
            onClick={() => (confirmDelete ? void run(() => api.deleteRecipe(existing.id)).then(() => go(routeHash({ view: "dinner" }))) : setConfirmDelete(true))}
          >
            {confirmDelete ? "Wirklich löschen?" : "Löschen"}
          </button>
        )}
        {onBack ? (
          <button type="button" className="btn" onClick={onBack}>
            Zurück
          </button>
        ) : (
          <a className="btn" href={routeHash({ view: "dinner" })}>
            Abbrechen
          </a>
        )}
        <button type="submit" className="btn primary" disabled={saving}>
          {saving && <span className="spinner" />}
          {saving ? "Speichert …" : saveLabel}
        </button>
      </div>
    </form>
  );
}

const CHECKS_KEY = (id: string) => `quarto.einkauf.kochen.${id}`;

function readChecks(id: string): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(CHECKS_KEY(id)) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function writeChecks(id: string, checks: string[]): void {
  try {
    if (checks.length) sessionStorage.setItem(CHECKS_KEY(id), JSON.stringify(checks));
    else sessionStorage.removeItem(CHECKS_KEY(id));
  } catch {
    /* ohne Speicher gelten die Häkchen nur, solange die Seite offen ist */
  }
}

/** Bildschirm bleibt an, solange die Kochansicht offen ist. Nach dem Wechsel in eine andere App neu anfordern. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let active = true;
    const request = async () => {
      try {
        if (active && document.visibilityState === "visible" && "wakeLock" in navigator) lock = await navigator.wakeLock.request("screen");
      } catch {
        /* Akku-Sparmodus oder nicht unterstützt */
      }
    };
    void request();
    const onVisible = () => void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

/** Abgehakte Zutaten gleiten an ihren neuen Platz (FLIP): Position vor und nach dem Umsortieren vergleichen. */
function useSlide() {
  const ref = useRef<HTMLDivElement>(null);
  const rects = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.querySelectorAll<HTMLElement>("[data-key]").forEach((el) => {
      const key = el.dataset.key ?? "";
      const old = rects.current.get(key);
      const now = el.getBoundingClientRect();
      rects.current.set(key, now);
      if (still || !old || (old.top === now.top && old.left === now.left)) return;
      el.animate([{ transform: `translate(${old.left - now.left}px, ${old.top - now.top}px)` }, { transform: "none" }], {
        duration: 500,
        easing: "cubic-bezier(.2, .8, .2, 1)",
      });
    });
  });
  return ref;
}

/** Kochansicht: alle Zutaten groß zum Abhaken. Häkchen gelten nur für diesen Kochvorgang. */
export function CookView({ id, state, run, api }: { id: string; state: State; run: Run; api: EinkaufApi }) {
  const recipe = state.recipes.find((r) => r.id === id);
  const [checks, setChecks] = useState<string[]>(() => readChecks(id));
  const listRef = useSlide();
  useWakeLock();
  // Gekocht-Pille nur zeigen, solange der untere Gekocht-Knopf nicht im Bild ist
  const actionsRef = useRef<HTMLDivElement>(null);
  const [actionsVisible, setActionsVisible] = useState(false);
  useEffect(() => {
    const el = actionsRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setActionsVisible(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [recipe?.id]);
  if (!recipe) return <div className="empty">Essen nicht gefunden</div>;
  // Offene oben in Rezept-Reihenfolge, abgehakte darunter
  const items = recipe.ingredients.map((ing, i) => ({ ing, key: `${i}:${ing.name}` }));
  const sorted = [...items.filter((x) => !checks.includes(x.key)), ...items.filter((x) => checks.includes(x.key))];

  const meal = state.meals.find((m) => m.recipe === id && m.bought) ?? state.meals.find((m) => m.recipe === id);
  const toggle = (key: string) => {
    const next = checks.includes(key) ? checks.filter((k) => k !== key) : [...checks, key];
    setChecks(next);
    writeChecks(id, next);
  };
  const allDone = items.length > 0 && items.every((x) => checks.includes(x.key));
  const cooked = () => {
    writeChecks(id, []);
    if (meal) void run(() => api.recipeCooked(id)).then(() => run(() => api.deactivateMeal(meal.id))).then(() => go(routeHash({ view: "dinner" })));
    else go(routeHash({ view: "dinner" }));
  };

  return (
    <div className="cook">
      <div className="cook-head">
        <a href={routeHash({ view: "dinner" })} className="back">
          <i className="bi bi-chevron-left" />
          Family Dinner
        </a>
        <span className="mono muted">
          {checks.length} von {recipe.ingredients.length}
        </span>
      </div>
      <h2 className="cook-title">{recipe.name}</h2>
      {recipe.url && (
        <a className="cook-link" href={recipe.url} target="_blank" rel="noopener noreferrer">
          <i className="bi bi-box-arrow-up-right" />
          Originalrezept
          {urlHost(recipe.url) && <span className="muted">{urlHost(recipe.url)}</span>}
        </a>
      )}
      <div className="list" ref={listRef}>
        {recipe.ingredients.length === 0 && <div className="empty">Keine Zutaten eingetragen</div>}
        {sorted.map(({ ing, key }) => {
          const done = checks.includes(key);
          const qty = formatQty(ing.qty, ing.unit);
          return (
            <button key={key} data-key={key} type="button" className={`row item-row cook-row${done ? " checked" : ""}`} onClick={() => toggle(key)}>
              <span className="check">
                <i className="bi bi-check" />
              </span>
              <span className="row-main">
                <span className="row-line">
                  <span className="name">
                    {ing.name}
                    {ing.pantry && <span className="origin">Vorrat</span>}
                  </span>
                  {qty && <span className="mono qty">{qty}</span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {recipe.steps && recipe.steps.length > 0 && (
        <>
          <div className="section-head cook-steps-head">
            <span>Zubereitung</span>
            <span className="rule" />
          </div>
          <ol className="cook-steps">
            {recipe.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </>
      )}
      <div className="actions start cook-actions" ref={actionsRef}>
        <button type="button" className="btn primary" onClick={cooked}>
          <i className="bi bi-check2-circle" />
          {meal ? "Gekocht" : "Fertig"}
        </button>
        <a className="btn" href={routeHash({ view: "rezept", id })}>
          <i className="bi bi-pencil" />
          Bearbeiten
        </a>
      </div>
      {allDone && !actionsVisible && (
        <div className="cook-done" role="status">
          <b>Alle Zutaten abgehakt</b>
          <button type="button" className="btn primary" onClick={cooked}>
            {meal ? "Gekocht" : "Fertig"}
          </button>
        </div>
      )}
      {meal && <p className="hint">„Gekocht“ nimmt das Essen aus der Planung. Noch nicht gekaufte Zutaten verschwinden von der Einkaufsliste.</p>}
    </div>
  );
}

/** Fehlertext für den Import: Serverantwort ohne Statuscode, sonst ein Hinweis zur Verbindung. */
function importProblem(err: unknown): string {
  if (err instanceof OfflineError) return "Keine Verbindung oder die Seite hat zu lange gebraucht. Bitte nochmal versuchen.";
  if (err instanceof ApiError) return err.message.replace(/ \(\d+\)$/, "");
  return err instanceof Error ? err.message : "Import fehlgeschlagen";
}

/** Kosten in Cent, z. B. „0,04 Cent“. Dollar und Euro sind bei Bruchteilen eines Cents gleich genug. */
export function costLabel(usd: number | null): string | null {
  if (usd === null) return null;
  const cent = usd * 100;
  return `${cent.toLocaleString("de-DE", { maximumFractionDigits: cent < 0.1 ? 3 : 2 })} Cent`;
}

const MAX_PHOTOS = 5;

/** Rezept aus einem Link, eingefügtem Text oder Fotos lesen, dann als Vorschau im Editor prüfen und speichern. */
export function ImportView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<"link" | "foto" | "text" | null>(null);
  const [text, setText] = useState("");
  const [showText, setShowText] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const start = async (load: () => Promise<ImportResult>, kind: "link" | "foto" | "text") => {
    setBusy(kind);
    setProblem(null);
    try {
      setResult(await load());
    } catch (err) {
      const message = importProblem(err);
      setProblem(message);
      // Seite blockt den Abruf: Text-Feld gleich aufmachen, der Link bleibt stehen und kommt ins Rezept
      if (kind === "link" && message.includes("automatischen Abrufe")) setShowText(true);
    } finally {
      setBusy(null);
    }
  };

  const fromLink = () => {
    if (!link.trim()) return setProblem("Bitte einen Link einfügen");
    void start(() => api.importRecipe({ url: link.trim() }), "link");
  };

  // Bei Text und Fotos den Link mitschicken, wenn einer drinsteht (Seite, die den Abruf blockt)
  const withLink = () => (cleanUrl(link) ? { url: cleanUrl(link) as string } : {});

  const fromPhotos = (files: FileList | null) => {
    const list = Array.from(files ?? []).slice(0, MAX_PHOTOS);
    if (!list.length) return;
    void start(async () => api.importRecipe({ bilder: await Promise.all(list.map(shrinkImage)), ...withLink() }), "foto");
  };

  const fromText = () => {
    if (text.trim().length < 20) return setProblem("Bitte den ganzen Rezepttext einfügen");
    void start(() => api.importRecipe({ text: text.trim(), ...withLink() }), "text");
  };

  if (result) {
    const cost = costLabel(result.usd);
    return (
      <>
        <div className="banner import-note">
          <i className={`bi ${result.ki ? "bi-magic" : "bi-info-circle"}`} />
          <span>
            {result.ki ? "Vorschau: bitte prüfen und speichern." : "KI gerade nicht verfügbar: Zutaten nur grob zerlegt, bitte Mengen prüfen."}
            {cost && <span className="muted"> KI-Kosten {cost}.</span>}
          </span>
        </div>
        <RecipeEditor id="neu" state={state} run={run} api={api} draft={result.recipe} onBack={() => setResult(null)} />
      </>
    );
  }

  return (
    <div className="import">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          fromLink();
        }}
      >
        <label className="field">
          <span>Link zum Rezept</span>
          <input
            inputMode="url"
            value={link}
            placeholder="https://www.chefkoch.de/rezepte/…"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={busy !== null}
            onChange={(e) => setLink(e.target.value)}
          />
        </label>
        <button type="submit" className="btn primary import-btn" disabled={busy !== null}>
          {busy === "link" ? <span className="spinner" /> : <i className="bi bi-link-45deg" />}
          {busy === "link" ? "Lese Rezept …" : "Rezept laden"}
        </button>
      </form>
      <div className="import-or">
        <span className="rule" />
        <span>oder</span>
        <span className="rule" />
      </div>
      <label className={`btn import-btn import-photo${busy !== null ? " disabled" : ""}`}>
        {busy === "foto" ? <span className="spinner" /> : <i className="bi bi-camera" />}
        {busy === "foto" ? "Lese Fotos …" : "Foto oder Screenshots"}
        <input
          type="file"
          accept="image/*"
          multiple
          disabled={busy !== null}
          onChange={(e) => {
            fromPhotos(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      <p className="hint">Kochbuchseite fotografieren oder bis zu {MAX_PHOTOS} Screenshots einer Rezeptseite auswählen. Das Lesen dauert ein paar Sekunden.</p>
      {showText ? (
        <div className="import-text">
          <label className="field">
            <span>Rezepttext</span>
            <textarea
              value={text}
              rows={8}
              placeholder="Auf der Rezeptseite Zutaten und Zubereitung markieren, kopieren und hier einfügen"
              disabled={busy !== null}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button type="button" className="btn primary import-btn" disabled={busy !== null} onClick={fromText}>
            {busy === "text" ? <span className="spinner" /> : <i className="bi bi-text-paragraph" />}
            {busy === "text" ? "Lese Text …" : "Text lesen"}
          </button>
        </div>
      ) : (
        <button type="button" className="btn import-btn import-text-open" disabled={busy !== null} onClick={() => setShowText(true)}>
          <i className="bi bi-clipboard" />
          Rezepttext einfügen
        </button>
      )}
      {problem && <p className="error">{problem}</p>}
      <p className="hint import-info">
        Bei einem Link nimmt Quarto die Rezeptdaten der Seite, die KI rechnet nur die Zutaten in deine Einheiten um und ordnet sie deinen Artikeln zu. Gespeichert wird erst, wenn du in der Vorschau auf Speichern tippst.
      </p>
      <a className="btn import-cancel" href={routeHash({ view: "dinner" })}>
        Abbrechen
      </a>
    </div>
  );
}
