import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ApiError, OfflineError, type EinkaufApi, type ImportResult, type Recipe, type RecipeDraft, type State, type Store } from "./api";
import { shrinkImage } from "./foto";
import { newId } from "./offline";
import { byName, cookedAgo, cleanUrl, groupRecipes, emptyIngredient, formatQty, ingredientForms, nextSwipe, plannedCount, recipeFromForm, splitPlanned, routeHash, stepsText, storeChanges, storeFor, UNITS, urlHost, type IngredientForm } from "./logic";
import { NameField, StoreSelect } from "./parts";

type Run = (call: () => Promise<State>) => Promise<void>;

const go = (hash: string) => {
  window.location.hash = hash;
};

/** Alle Essen mit Rezept. Abhaken plant ein, Tipp auf den Namen öffnet die Kochansicht. */
export function DinnerView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  const [marks, setMarks] = useState<Record<string, number>>({});
  // Geplant = Zutaten noch auf der Liste, Diese Woche = eingekauft
  const bought = plannedCount(state.meals.filter((m) => m.bought));
  const planned = { ...plannedCount(state.meals.filter((m) => !m.bought)), ...marks };
  const recipes = [...state.recipes].sort(byName);
  const week = splitPlanned(recipes, bought).week;
  const { week: plan, rest: unplanned } = splitPlanned(recipes, planned);
  const rest = unplanned.filter((r) => !bought[r.id]);

  const settle = (id: string, call: () => Promise<State>) =>
    void run(call).finally(() => setMarks((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== id))));

  const toggle = (r: Recipe) => {
    const count = planned[r.id] ?? 0;
    if (count > 0) {
      // Das zuletzt geplante wieder herausnehmen
      const meal = [...state.meals].reverse().find((m) => m.recipe === r.id && !m.bought);
      if (!meal) return;
      setMarks((m) => ({ ...m, [r.id]: count - 1 }));
      settle(r.id, () => api.deactivateMeal(meal.id));
    } else {
      setMarks((m) => ({ ...m, [r.id]: 1 }));
      settle(r.id, () => api.activateMeal(r.id));
    }
  };

  const again = (r: Recipe) => {
    setMarks((m) => ({ ...m, [r.id]: (planned[r.id] ?? 0) + 1 }));
    settle(r.id, () => api.activateMeal(r.id));
  };

  // Diese Woche ohne Haken: weg nur über „Gekocht“ in der Kochansicht
  const row = (r: Recipe, inWeek = false) => {
    const count = (inWeek ? bought : planned)[r.id] ?? 0;
    return (
      <div key={r.id} className={`row item-row dinner-row${count ? " checked staple-on" : ""}`}>
        {!inWeek && (
          <button type="button" className="check" aria-label={count ? "Nicht mehr einplanen" : "Einplanen"} onClick={() => toggle(r)}>
            <i className="bi bi-check" />
          </button>
        )}
        <div className="row-main">
          <a className="row-line" href={routeHash({ view: "kochen", id: r.id })}>
            <span className="name">
              {r.name}
              <span className="origin">{r.ingredients.length === 1 ? "1 Zutat" : `${r.ingredients.length} Zutaten`}</span>
            </span>
            {count > 1 && <span className="chip ok">{count}×</span>}
          </a>
        </div>
        <div className="row-tools">
          {(count > 0 || inWeek) && (
            <button type="button" className="icon-btn small" aria-label="Noch einmal einplanen" onClick={() => again(r)}>
              <i className="bi bi-plus-lg" />
            </button>
          )}
          <a className="icon-btn small" aria-label="Bearbeiten" href={routeHash({ view: "rezept", id: r.id })}>
            <i className="bi bi-pencil" />
          </a>
        </div>
      </div>
    );
  };

  return (
    <>
      <p className="hint">Abhaken plant das Essen ein, die Zutaten landen auf der Einkaufsliste. Nach „Einkauf abschließen“ steht es unter „Diese Woche“. Tipp auf den Namen öffnet die Kochansicht.</p>
      {recipes.length === 0 && <div className="empty">Noch keine Essen</div>}
      {week.length > 0 && (
        <>
          <div className="section-head">
            <span>Diese Woche</span>
            <span className="mono muted">{week.length}</span>
            <span className="rule" />
          </div>
          <div className="list">{week.map((r) => row(r, true))}</div>
        </>
      )}
      {plan.length > 0 && (
        <>
          <div className="section-head">
            <span>Geplant</span>
            <span className="mono muted">{plan.length}</span>
            <span className="rule" />
          </div>
          <div className="list">{plan.map((r) => row(r))}</div>
        </>
      )}
      {groupRecipes(rest, state.dinnerGroups ?? []).map((g) => (
        <div key={g.id}>
          <div className="section-head">
            <span>{g.name}</span>
            <span className="mono muted">{g.recipes.length}</span>
            <span className="rule" />
          </div>
          <div className="list">{g.recipes.map((r) => row(r))}</div>
        </div>
      ))}
      <div className="dinner-add">
        <a className="ghost-btn" href={routeHash({ view: "swipe" })}>
          <i className="bi bi-shuffle" />
          Was essen wir?
        </a>
        <a className="ghost-btn" href={routeHash({ view: "rezept", id: "neu" })}>
          <i className="bi bi-plus-lg" />
          Neues Essen
        </a>
        <a className="ghost-btn" href={routeHash({ view: "rezept", id: "import" })}>
          <i className="bi bi-magic" />
          Rezept importieren
        </a>
        <a className="ghost-btn" href={routeHash({ view: "rezept", id: "kategorien" })}>
          <i className="bi bi-tags" />
          Kategorien
        </a>
      </div>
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
  const group = state.dinnerGroups?.find((g) => g.id === next?.group)?.name;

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
            {group && <span className="swipe-group">{group}</span>}
            <h2>{next.name}</h2>
            <div className="swipe-chips">
              {next.ingredients.map((i, n) => (
                <span key={n} className={i.pantry ? "dim" : ""}>
                  {i.name}
                </span>
              ))}
            </div>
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
  stores,
  onNewStore,
  onChange,
  onRemove,
  autoFocus,
}: {
  row: IngredientForm;
  suggestions: State["suggestions"];
  stores: Store[];
  onNewStore: (store: Store) => void;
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
      <div className="ing-store">
        <StoreSelect value={row.store ?? storeFor(row.name, suggestions)} stores={stores} onChange={(store) => onChange({ ...row, store })} onNew={onNewStore} />
      </div>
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
  // Name einer im Select neu angelegten Kategorie, null = keine neue
  const [newGroup, setNewGroup] = useState<string | null>(null);
  const [newGroupId] = useState(newId);
  const [rows, setRows] = useState<IngredientForm[]>(() => (start?.ingredients.length ? ingredientForms(start.ingredients) : [emptyIngredient()]));
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Fest pro Formular: tippt man zweimal auf Speichern, legt der Server das Rezept trotzdem nur einmal an
  const [newRecipeId] = useState(newId);
  const [saving, setSaving] = useState(false);

  if (id !== "neu" && !existing) return <div className="empty">Essen nicht gefunden</div>;

  const save = () => {
    const groups = state.dinnerGroups ?? [];
    const typed = newGroup?.trim() ?? "";
    if (newGroup !== null && !typed) return setProblem("Name der neuen Kategorie fehlt");
    const same = groups.find((g) => g.name.toLowerCase() === typed.toLowerCase());
    const recipe = recipeFromForm(name, rows, link, steps, newGroup === null ? group : (same?.id ?? newGroupId), noSwipe);
    if (typeof recipe === "string") {
      setProblem(recipe);
      return;
    }
    if (saving) return;
    setSaving(true);
    // Neue Kategorie zuerst anlegen, vor „Sonstiges“
    const other = groups.filter((g) => g.id === "sonstiges");
    const addGroup = newGroup !== null && !same ? () => api.saveDinnerGroups([...groups.filter((g) => g.id !== "sonstiges"), { id: newGroupId, name: typed }, ...other]) : null;
    const itemStores = storeChanges(rows, state.suggestions);
    const saveRecipe = () => (existing ? api.editRecipe(existing.id, recipe) : api.addRecipe(recipe, newRecipeId));
    void run(async () => {
      if (addGroup) await addGroup();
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

  return (
    <form
      className="recipe-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="field">
        <span>Name</span>
        <input value={name} placeholder="Lasagne" autoCapitalize="sentences" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Kategorie</span>
        {newGroup !== null ? (
          <span className="new-group">
            <input value={newGroup} placeholder="z. B. Beikost" autoFocus autoCapitalize="sentences" onChange={(e) => setNewGroup(e.target.value)} />
            <button type="button" className="icon-btn small" aria-label="Doch keine neue Kategorie" onClick={() => setNewGroup(null)}>
              <i className="bi bi-x-lg" />
            </button>
          </span>
        ) : (
        <select value={group} onChange={(e) => (e.target.value === "+neu" ? setNewGroup("") : setGroup(e.target.value))}>
          <option value="">Sonstiges</option>
          {(state.dinnerGroups ?? [])
            .filter((g) => g.id !== "sonstiges")
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          <option value="+neu">+ Neue Kategorie …</option>
        </select>
        )}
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
            stores={state.stores ?? []}
            onNewStore={(store) => void run(() => api.saveStore(store))}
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
          {saving ? "Speichert …" : "Speichern"}
        </button>
      </div>
    </form>
  );
}

/** Rezept-Kategorien anlegen, umbenennen, sortieren und löschen. Rezepte gelöschter Kategorien landen unter „Sonstiges“. */
export function GroupsView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  const [rows, setRows] = useState(() => (state.dinnerGroups ?? []).map((g) => ({ ...g, key: g.id })));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: string, name: string) => setRows(rows.map((r) => (r.key === key ? { ...r, name } : r)));
  const move = (i: number, by: number) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setRows(next);
  };
  const save = () => {
    const list = rows.filter((r) => r.name.trim()).map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim() }));
    if (new Set(list.map((r) => r.name.toLowerCase())).size !== list.length) return setProblem("Jeder Name nur einmal");
    setSaving(true);
    void run(() => api.saveDinnerGroups(list))
      .then(() => go(routeHash({ view: "dinner" })))
      .finally(() => setSaving(false));
  };

  return (
    <form
      className="recipe-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="ing-list">
        {rows.map((r, i) => (
          <div key={r.key} className="ing-row">
            <input className="inline-input" aria-label="Name der Kategorie" value={r.name} placeholder="Kategorie" autoCapitalize="sentences" onChange={(e) => set(r.key, e.target.value)} />
            <button type="button" className="icon-btn small" aria-label="Nach oben" disabled={i === 0} onClick={() => move(i, -1)}>
              <i className="bi bi-arrow-up" />
            </button>
            <button type="button" className="icon-btn small" aria-label="Nach unten" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
              <i className="bi bi-arrow-down" />
            </button>
            <button type="button" className="icon-btn small" aria-label="Kategorie löschen" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>
              <i className="bi bi-x-lg" />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="ghost-btn" onClick={() => setRows([...rows, { id: "", name: "", key: newId() }])}>
        <i className="bi bi-plus-lg" />
        Kategorie
      </button>
      <p className="hint">Die Reihenfolge hier gilt auch in Family Dinner. Essen ohne Kategorie oder aus gelöschten Kategorien stehen unter „Sonstiges“.</p>
      {problem && <p className="error">{problem}</p>}
      <div className="actions recipe-actions">
        <a className="btn" href={routeHash({ view: "dinner" })}>
          Abbrechen
        </a>
        <button type="submit" className="btn primary" disabled={saving}>
          {saving && <span className="spinner" />}
          {saving ? "Speichert …" : "Speichern"}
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
