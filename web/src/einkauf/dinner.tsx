import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { ApiError, OfflineError, type EinkaufApi, type ImportResult, type Recipe, type RecipeDraft, type State } from "./api";
import { shrinkImage } from "./foto";
import { GroupLogo } from "./icons";
import { newId, type EinkaufStore } from "./offline";
import { byName, cookedAgo, cleanUrl, groupRecipes, DEFAULT_PORTIONS, formatQty, hasAmounts, ingredientForms, missingPortions, nextSwipe, plannedCount, recipeFromForm, routeHash, scaleQty, stepsText, norm, storesFor, totalPortions, UNITS, urlHost, withPortions, type IngredientForm } from "./logic";
import { feiern } from "../erfolg";
import { Dialog } from "../todo/dialogs";
import { NameField, QuickAdd, StoreCards, type StoreCard } from "./parts";

type Run = (call: () => Promise<State>) => Promise<void>;

const go = (hash: string) => {
  window.location.hash = hash;
};

/** Zahl mit Minus und Plus. */
export function PortionStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="portion-stepper">
      <button type="button" aria-label="Eine Portion weniger" disabled={value <= 1} onClick={() => onChange(value - 1)}>
        <i className="bi bi-dash-lg" />
      </button>
      <b aria-live="polite">{value}</b>
      <button type="button" aria-label="Eine Portion mehr" disabled={value >= 99} onClick={() => onChange(value + 1)}>
        <i className="bi bi-plus-lg" />
      </button>
    </div>
  );
}

/** Blatt von unten, fragt nach den Portionen. Kennt das Rezept seine eigene Größe noch nicht, kommt einmal zuerst diese Frage. */
function PortionSheet({ recipe, value, action, run, api, onPick, onClose }: { recipe: Recipe; /** Vorauswahl, sonst die Größe des Rezepts. */ value: number | null; action: string; run: Run; api: EinkaufApi; onPick: (n: number) => void; onClose: () => void }) {
  const base = recipe.portions;
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const n = picked ?? (base ? (value ?? base) : DEFAULT_PORTIONS);
  const next = () => {
    if (base) return onPick(n);
    setBusy(true);
    void run(async () => {
      const saved = await api.editRecipe(recipe.id, withPortions(recipe, n));
      setPicked(null);
      return saved;
    }).finally(() => setBusy(false));
  };
  return (
    <Dialog title={recipe.name} small onClose={onClose}>
      <div className="portion-ask">
        <p>{base ? "Wie viele Portionen?" : "Für wie viele Portionen ist das Rezept?"}</p>
        <PortionStepper value={n} onChange={setPicked} />
        <button type="button" className="btn primary wide" disabled={busy} onClick={next}>
          {base ? action : "Weiter"}
        </button>
      </div>
    </Dialog>
  );
}

/** Einmal alle Rezepte ohne Portionszahl durchgehen, Karte für Karte. */
export function PortionsView({ state, run, api }: { state: State; run: Run; api: EinkaufApi }) {
  // Beim Öffnen festhalten, sonst rutschen die Karten nach jedem Speichern nach
  const [ids] = useState(() => missingPortions(state.recipes).map((r) => r.id));
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (i: number) => {
    setPicked(null);
    setIndex(i);
    window.scrollTo(0, 0);
  };
  const recipes = ids.flatMap((id) => state.recipes.find((r) => r.id === id) ?? []);
  const recipe = recipes[index];
  if (!recipe)
    return (
      <div className="empty">
        Fertig
        <a className="ghost-btn" href={routeHash({ view: "dinner" })}>
          Family Dinner
        </a>
      </div>
    );
  const n = picked ?? recipe.portions ?? DEFAULT_PORTIONS;
  const save = () => {
    setBusy(true);
    void run(async () => {
      const saved = await api.editRecipe(recipe.id, withPortions(recipe, n));
      show(index + 1);
      return saved;
    }).finally(() => setBusy(false));
  };
  return (
    <>
      <div className="cards-progress">
        <b>
          {index + 1} von {recipes.length}
        </b>
        <span>noch {recipes.length - index - 1}</span>
        <progress max={recipes.length} value={index + 1} aria-label="Fortschritt" />
      </div>
      <div className="shop store-card">
        <h2>{recipe.name}</h2>
        <small>{recipe.ingredients.map((i) => [formatQty(i.qty, i.unit), i.name].filter(Boolean).join(" ")).join(", ")}</small>
        <p className="portion-question">Für wie viele Portionen?</p>
        <PortionStepper value={n} onChange={setPicked} />
      </div>
      <button type="button" className="btn primary wide" disabled={busy} onClick={save}>
        {index === recipes.length - 1 ? "Speichern" : "Weiter"}
      </button>
      <div className="cards-more">
        {index > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => show(index - 1)}>
            <i className="bi bi-arrow-left" /> Zurück
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => show(index + 1)}>
          Später
        </button>
      </div>
    </>
  );
}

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
  // Essen, für das gerade nach den Portionen gefragt wird
  const [asking, setAsking] = useState<string | null>(null);
  const asked = recipes.find((r) => r.id === asking);
  const portions = (r: Recipe, isBought: boolean) => totalPortions(state.meals.filter((m) => m.recipe === r.id && !!m.bought === isBought), r.portions);

  // Bis der Server antwortet, sind die Knöpfe des Essens gesperrt: sonst nähme schnelles Tippen dasselbe Essen zweimal heraus
  const change = (r: Recipe, by: 1 | -1, call: () => Promise<State>) => {
    setMarks((m) => ({ ...m, [r.id]: (planned[r.id] ?? 0) + by }));
    void run(call).finally(() => setMarks((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== r.id))));
  };
  // Ohne Angabe kommt ein ganzes Rezept dazu: aus Pizza für 4 wird Pizza für 8
  const more = (r: Recipe, n?: number) => change(r, 1, () => api.activateMeal(r.id, n));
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
          <div className="empty">Noch nichts eingekauft</div>
        ) : (
          <div className="dinner-box">
            {week.map((r) => (
              <div key={r.id} className="dinner-line">
                <span className="name">{r.name}</span>
                {portions(r, true) ? <span className="muted">{portions(r, true)} Portionen</span> : bought[r.id] > 1 && <span className="mono">{bought[r.id]}×</span>}
                <a className="dinner-btn dinner-cook" aria-label={`${r.name} kochen`} href={routeHash({ view: "kochen", id: r.id })}>
                  <GroupLogo id="curry" />
                </a>
              </div>
            ))}
          </div>
        ))}

      {tab === "geplant" &&
        (plan.length === 0 ? (
          <div className="empty">Nichts geplant</div>
        ) : (
          <div className="dinner-box">
            {plan.map((r) => (
              <div key={r.id} className="dinner-line">
                <span className="name">{r.name}</span>
                <span className="dinner-count">
                  <button type="button" className="dinner-btn" aria-label={planned[r.id] > 1 ? `${r.name} einmal weniger` : `${r.name} nicht mehr einplanen`} disabled={r.id in marks} onClick={() => less(r)}>
                    <i className={`bi ${planned[r.id] > 1 ? "bi-dash-lg" : "bi-x-lg"}`} />
                  </button>
                  <span className="mono">
                    {portions(r, false) ?? `${planned[r.id]}×`}
                    {portions(r, false) && <small>Portionen</small>}
                  </span>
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
                    <button type="button" className="dinner-btn" aria-label={`${r.name} einplanen`} disabled={r.id in marks} onClick={() => (hasAmounts(r) ? setAsking(r.id) : more(r))}>
                      <i className="bi bi-plus-lg" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {asked && (
        <PortionSheet
          recipe={asked}
          value={null}
          action="Einplanen"
          run={run}
          api={api}
          onClose={() => setAsking(null)}
          onPick={(n) => {
            setAsking(null);
            more(asked, n);
          }}
        />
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
            className={`swipe-card${dx > 0 ? " yes" : dx < 0 ? " no" : ""}`}
            style={{ "--zug": Math.min(Math.abs(dx) / 90, 1), transform: `translateX(${dx}px) rotate(${dx / 20}deg)`, transition: start.current === null ? "transform .2s" : "none" } as CSSProperties}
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
          {state.recipes.length ? `Fertig, ${week} eingeplant` : "Noch keine Essen"}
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
}: {
  row: IngredientForm;
  suggestions: State["suggestions"];
  onChange: (row: IngredientForm) => void;
  onRemove: () => void;
}) {
  return (
    <div className="ing-row">
      <NameField
        label="Zutat"
        placeholder="Zutat"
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
      <button type="button" className="icon-btn small" aria-label="Zutat entfernen" onClick={onRemove}>
        <i className="bi bi-x-lg" />
      </button>
    </div>
  );
}

/** Rezept anlegen oder bearbeiten: Name und Zutaten mit Menge und Einheit. Mit `draft` als Vorschau eines Imports. */
export function RecipeEditor({ id, state, run, api, draft, onBack }: { id: string; state: State; run: Run; api: EinkaufApi; draft?: RecipeDraft; onBack?: () => void }) {
  const existing = state.recipes.find((r) => r.id === id);
  const start = existing ?? draft;
  const [name, setName] = useState(start?.name ?? "");
  const [link, setLink] = useState(start?.url ?? "");
  const [steps, setSteps] = useState(stepsText(start?.steps));
  const [group, setGroup] = useState(existing?.group ?? "");
  const [portions, setPortions] = useState(String(start?.portions ?? ""));
  const [noSwipe, setNoSwipe] = useState(existing?.noSwipe ?? false);
  const [rows, setRows] = useState<IngredientForm[]>(() => ingredientForms(start?.ingredients ?? []));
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
    const recipe = recipeFromForm(name, rows, link, steps, group, noSwipe, portions);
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
    <div className="recipe-form">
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
        <span>Portionen</span>
        <input inputMode="numeric" value={portions} placeholder="4" onChange={(e) => setPortions(e.target.value)} />
      </label>
      <label className="field">
        <span>Link zum Originalrezept</span>
        <input
          inputMode="url"
          value={link}
          placeholder="chefkoch.de/rezepte/…"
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
      <QuickAdd placeholder="Neu: 250 g Rote Linsen" suggestions={state.suggestions} onAdd={(item) => setRows((r) => [...r, ...ingredientForms([item])])} addOnBlur />
      <div className="ing-list">
        {rows.map((row) => (
          <IngredientRow
            key={row.key}
            row={row}
            suggestions={state.suggestions}
            onChange={(next) => setRows(rows.map((r) => (r.key === row.key ? next : r)))}
            onRemove={() => setRows(rows.filter((r) => r.key !== row.key))}
          />
        ))}
      </div>
      <label className="field steps-field">
        <span>Zubereitung, ein Schritt pro Zeile (optional)</span>
        <textarea value={steps} rows={Math.min(12, Math.max(3, steps.split("\n").length + 1))} placeholder="Zwiebeln anbraten" onChange={(e) => setSteps(e.target.value)} />
      </label>
      <label className="recipe-check">
        <input type="checkbox" checked={noSwipe} onChange={(e) => setNoSwipe(e.target.checked)} />
        Nicht in „Was essen wir?“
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
        <button type="button" className="btn primary" disabled={saving} onClick={() => save()}>
          {saving && <span className="spinner" />}
          {saving ? "Speichert …" : saveLabel}
        </button>
      </div>
    </div>
  );
}

const PORTIONS_KEY = (id: string) => `quarto.einkauf.portionen.${id}`;

function readPortions(id: string): number | null {
  try {
    return Number(sessionStorage.getItem(PORTIONS_KEY(id))) || null;
  } catch {
    return null;
  }
}

function writePortions(id: string, portions: number | null): void {
  try {
    if (portions) sessionStorage.setItem(PORTIONS_KEY(id), String(portions));
    else sessionStorage.removeItem(PORTIONS_KEY(id));
  } catch {
    /* ohne Speicher gilt die Auswahl nur, solange die Seite offen ist */
  }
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
export function CookView({ id, state, run, push, api }: { id: string; state: State; run: Run; push: EinkaufStore["push"]; api: EinkaufApi }) {
  const recipe = state.recipes.find((r) => r.id === id);
  const [checks, setChecks] = useState<string[]>(() => readChecks(id));
  const [picked, setPicked] = useState<number | null>(() => readPortions(id));
  // Mitten im Kochen (schon etwas abgehakt) nicht noch einmal fragen
  const [asking, setAsking] = useState(() => !!recipe && hasAmounts(recipe) && !(readPortions(id) && readChecks(id).length));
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

  const open = state.meals.filter((m) => m.recipe === id);
  const bought = open.filter((m) => m.bought);
  const ready = bought.length ? bought : open;
  const planned = totalPortions(ready, recipe.portions);
  // Mit Portionen kocht man alles Eingekaufte auf einmal (Pizza für 8), ohne bleibt es bei einem Essen je „Gekocht“
  const meals = planned ? ready : ready.slice(0, 1);
  const meal = meals[0];
  const portions = recipe.portions ? (picked ?? planned ?? recipe.portions) : null;
  const pick = (n: number) => {
    setPicked(n);
    writePortions(id, n);
    setAsking(false);
  };
  const toggle = (key: string) => {
    const next = checks.includes(key) ? checks.filter((k) => k !== key) : [...checks, key];
    setChecks(next);
    writeChecks(id, next);
  };
  const allDone = items.length > 0 && items.every((x) => checks.includes(x.key));
  const cooked = () => {
    writeChecks(id, []);
    writePortions(id, null);
    // Sofort feiern und zurück, der Server zieht im Hintergrund nach
    if (meals.length) void push({ type: "cooked", recipe: id, meals: meals.map((m) => m.id) });
    feiern("topf", recipe.name, "Gekocht", () => go(routeHash({ view: "dinner" })));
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
      {hasAmounts(recipe) && (
        <button type="button" className="cook-portions" onClick={() => setAsking(true)}>
          {portions ? `${portions} ${portions === 1 ? "Portion" : "Portionen"}` : "Portionen angeben"}
          <i className="bi bi-pencil" />
        </button>
      )}
      {asking && <PortionSheet recipe={recipe} value={portions} action="Los kochen" run={run} api={api} onPick={pick} onClose={() => setAsking(false)} />}
      <div className="list" ref={listRef}>
        {recipe.ingredients.length === 0 && <div className="empty">Keine Zutaten eingetragen</div>}
        {sorted.map(({ ing, key }) => {
          const done = checks.includes(key);
          const qty = formatQty(scaleQty(ing.qty, ing.unit, portions, recipe.portions), ing.unit);
          return (
            <button key={key} data-key={key} type="button" className={`row item-row cook-row${done ? " checked" : ""}`} onClick={() => toggle(key)}>
              <span className="check">
                <i className="bi bi-check" />
              </span>
              <span className="row-main">
                <span className="row-line">
                  <span className="name">
                    {ing.name}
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
    </div>
  );
}

/** Fehlertext für den Import: Serverantwort ohne Statuscode, sonst ein Hinweis zur Verbindung. */
function importProblem(err: unknown): string {
  if (err instanceof OfflineError) return "Hat nicht geklappt. Nochmal?";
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
            {result.ki ? "Bitte prüfen." : "KI offline, bitte Mengen prüfen."}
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
            placeholder="chefkoch.de/rezepte/…"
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
      <p className="hint">Foto oder bis zu {MAX_PHOTOS} Screenshots</p>
      {showText ? (
        <div className="import-text">
          <label className="field">
            <span>Rezepttext</span>
            <textarea
              value={text}
              rows={8}
              placeholder="Rezept hier einfügen"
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
