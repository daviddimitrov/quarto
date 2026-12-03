import { useEffect, useState } from "react";

import type { EinkaufApi, Recipe, State } from "./api";
import { byName, emptyIngredient, formatQty, ingredientForms, plannedCount, recipeFromForm, splitPlanned, routeHash, UNITS, urlHost, type IngredientForm } from "./logic";
import { NameField } from "./parts";

type Run = (call: () => Promise<State>) => Promise<void>;

const go = (hash: string) => {
  window.location.hash = hash;
};

/** Alle Essen mit Rezept. Abhaken plant ein, Tipp auf den Namen öffnet die Kochansicht. */
export function DinnerView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  const [marks, setMarks] = useState<Record<string, number>>({});
  const planned = { ...plannedCount(state.meals), ...marks };
  const recipes = [...state.recipes].sort(byName);
  // Eingeplante oben unter „Diese Woche“, alle anderen darunter
  const { week, rest } = splitPlanned(recipes, planned);

  const settle = (id: string, call: () => Promise<State>) =>
    void run(call).finally(() => setMarks((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== id))));

  const toggle = (r: Recipe) => {
    const count = planned[r.id] ?? 0;
    if (count > 0) {
      // Das zuletzt eingeplante wieder herausnehmen
      const meal = [...state.meals].reverse().find((m) => m.recipe === r.id);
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

  const row = (r: Recipe) => {
    const count = planned[r.id] ?? 0;
    return (
      <div key={r.id} className={`row item-row dinner-row${count ? " checked staple-on" : ""}`}>
        <button type="button" className="check" aria-label={count ? "Nicht mehr einplanen" : "Einplanen"} onClick={() => toggle(r)}>
          <i className="bi bi-check" />
        </button>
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
          {count > 0 && (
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
      <p className="hint">Abhaken plant das Essen ein, die Zutaten landen auf der Einkaufsliste. Tipp auf den Namen öffnet die Kochansicht.</p>
      {recipes.length === 0 && <div className="empty">Noch keine Essen</div>}
      {week.length > 0 && (
        <>
          <div className="section-head">
            <span>Diese Woche</span>
            <span className="mono muted">{week.length}</span>
            <span className="rule" />
          </div>
          <div className="list">{week.map(row)}</div>
        </>
      )}
      {rest.length > 0 && (
        <>
          {week.length > 0 && (
            <div className="section-head">
              <span>Alle Essen</span>
              <span className="mono muted">{rest.length}</span>
              <span className="rule" />
            </div>
          )}
          <div className="list">{rest.map(row)}</div>
        </>
      )}
      <a className="ghost-btn" href={routeHash({ view: "rezept", id: "neu" })}>
        <i className="bi bi-plus-lg" />
        Neues Essen
      </a>
    </>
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

/** Rezept anlegen oder bearbeiten: Name und Zutaten mit Menge, Einheit und „hab ich meist da“. */
export function RecipeEditor({ id, state, run, api }: { id: string; state: State; run: Run; api: EinkaufApi }) {
  const existing = state.recipes.find((r) => r.id === id);
  const [name, setName] = useState(existing?.name ?? "");
  const [link, setLink] = useState(existing?.url ?? "");
  const [rows, setRows] = useState<IngredientForm[]>(() => (existing ? ingredientForms(existing.ingredients) : [emptyIngredient()]));
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (id !== "neu" && !existing) return <div className="empty">Essen nicht gefunden</div>;

  const save = () => {
    const recipe = recipeFromForm(name, rows, link);
    if (typeof recipe === "string") {
      setProblem(recipe);
      return;
    }
    void run(() => (existing ? api.editRecipe(existing.id, recipe) : api.addRecipe(recipe))).then(() => go(routeHash({ view: "dinner" })));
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
        <a className="btn" href={routeHash({ view: "dinner" })}>
          Abbrechen
        </a>
        <button type="submit" className="btn primary">
          Speichern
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

/** Kochansicht: alle Zutaten groß zum Abhaken. Häkchen gelten nur für diesen Kochvorgang. */
export function CookView({ id, state, run, api }: { id: string; state: State; run: Run; api: EinkaufApi }) {
  const recipe = state.recipes.find((r) => r.id === id);
  const [checks, setChecks] = useState<string[]>(() => readChecks(id));
  useWakeLock();
  if (!recipe) return <div className="empty">Essen nicht gefunden</div>;

  const meal = state.meals.find((m) => m.recipe === id);
  const toggle = (key: string) => {
    const next = checks.includes(key) ? checks.filter((k) => k !== key) : [...checks, key];
    setChecks(next);
    writeChecks(id, next);
  };
  const cooked = () => {
    writeChecks(id, []);
    if (meal) void run(() => api.deactivateMeal(meal.id)).then(() => go(routeHash({ view: "dinner" })));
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
      <div className="list">
        {recipe.ingredients.length === 0 && <div className="empty">Keine Zutaten eingetragen</div>}
        {recipe.ingredients.map((ing, i) => {
          const key = `${i}:${ing.name}`;
          const done = checks.includes(key);
          const qty = formatQty(ing.qty, ing.unit);
          return (
            <button key={key} type="button" className={`row item-row cook-row${done ? " checked" : ""}`} onClick={() => toggle(key)}>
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
      <div className="actions start cook-actions">
        <button type="button" className="btn primary" onClick={cooked}>
          <i className="bi bi-check2-circle" />
          {meal ? "Gekocht" : "Fertig"}
        </button>
        <a className="btn" href={routeHash({ view: "rezept", id })}>
          <i className="bi bi-pencil" />
          Bearbeiten
        </a>
      </div>
      {meal && <p className="hint">„Gekocht“ nimmt das Essen aus der Planung. Noch nicht gekaufte Zutaten verschwinden von der Einkaufsliste.</p>}
    </div>
  );
}
