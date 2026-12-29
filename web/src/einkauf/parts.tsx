import { useEffect, useState, type FormEvent } from "react";

import { Dialog } from "../todo/dialogs";
import type { ItemInput, Store } from "./api";
import { UNITS, formatQty, matchSuggestions, parseQty, parseQuick, qtyStep, stepQty, storeNames, storesFor, toggleStore, type Suggestion } from "./logic";
import { newId } from "./offline";

/** Vorschläge unter einem Eingabefeld. onMouseDown statt onClick, damit das Feld den Fokus behält. */
function SuggestionList({ items, onPick }: { items: Suggestion[]; onPick: (s: Suggestion) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="suggest" role="listbox">
      {items.map((s) => (
        <button
          key={s.name}
          type="button"
          role="option"
          aria-selected="false"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(s)}
        >
          <i className="bi bi-arrow-return-right" />
          <span>{s.name}</span>
          {s.unit && <span className="mono muted">{s.unit}</span>}
        </button>
      ))}
    </div>
  );
}

/** Namensfeld mit Vorschlägen aus allen bisher eingetragenen Artikeln. */
export function NameField({
  value,
  suggestions,
  onChange,
  onPick,
  placeholder,
  autoFocus,
  label = "Artikel",
}: {
  value: string;
  suggestions: Suggestion[];
  onChange: (name: string) => void;
  onPick?: (s: Suggestion) => void;
  placeholder?: string;
  autoFocus?: boolean;
  label?: string;
}) {
  const [focused, setFocused] = useState(false);
  const items = focused ? matchSuggestions(value, suggestions) : [];
  return (
    <div className="name-field">
      <input
        type="text"
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="next"
        autoFocus={autoFocus}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value)}
      />
      <SuggestionList
        items={items}
        onPick={(s) => {
          onChange(s.name);
          onPick?.(s);
        }}
      />
    </div>
  );
}

/** Eingabezeile „+ 3 Eier“ mit Vorschlägen. Ein Vorschlag ersetzt nur den Namen, die Menge bleibt. */
export function QuickAdd({
  placeholder,
  suggestions,
  onAdd,
  addOnBlur,
}: {
  placeholder: string;
  suggestions: Suggestion[];
  onAdd: (item: ItemInput) => void;
  /** Im Formular: Getipptes zählt auch ohne Enter, sonst fehlt es nach dem Speichern. */
  addOnBlur?: boolean;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const parsed = parseQuick(text);
  const items = focused ? matchSuggestions(parsed.name, suggestions) : [];
  const add = () => {
    const item = parseQuick(text);
    if (!item.name || Number.isNaN(item.qty)) return;
    onAdd(item);
    setText("");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add();
  };
  const pick = (s: Suggestion) => {
    const prefix = parsed.qty === null ? "" : `${String(parsed.qty).replace(".", ",")} ${parsed.unit || s.unit} `;
    setText(`${prefix}${s.name}`);
  };
  return (
    <form className="quick-wrap" autoComplete="off" onSubmit={submit}>
      <div className="quick">
        <i className="bi bi-plus-lg" />
        <input
          type="text"
          aria-label={placeholder}
          placeholder={placeholder}
          autoCapitalize="sentences"
          enterKeyHint="done"
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (addOnBlur) add();
          }}
          onChange={(e) => setText(e.target.value)}
        />
        {text && (
          <button type="submit" className="quick-add" aria-label="Hinzufügen">
            <i className="bi bi-arrow-return-left" />
          </button>
        )}
      </div>
      <SuggestionList items={items} onPick={pick} />
    </form>
  );
}

/** Menge und Einheit nebeneinander. */
export function QtyFields({
  qty,
  unit,
  onQty,
  onUnit,
}: {
  qty: string;
  unit: string;
  onQty: (qty: string) => void;
  onUnit: (unit: string) => void;
}) {
  const invalid = Number.isNaN(parseQty(qty));
  return (
    <div className="grid2">
      <label className="field">
        <span>Menge</span>
        <input inputMode="decimal" enterKeyHint="done" value={qty} aria-invalid={invalid} onChange={(e) => onQty(e.target.value)} />
      </label>
      <label className="field">
        <span>Einheit</span>
        <select value={unit} onChange={(e) => onUnit(e.target.value)}>
          <option value="">–</option>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Läden an- und abwählen, in denen es den Artikel gibt. „+ Neu“ legt einen Laden beim Verlassen des Felds an und wählt ihn gleich aus. */
function StorePicker({ big, value, stores, onChange, onNew }: { /** Große Knöpfe mit Symbol für die Zuordnen-Karte. */ big?: boolean; value: string[]; stores: Store[]; onChange: (ids: string[]) => void; onNew: (store: Store) => void }) {
  // Name, der gerade getippt wird, null = Auswahl
  const [typed, setTyped] = useState<string | null>(null);
  // Bis der Server geantwortet hat, stehen neue Läden noch nicht in `stores`
  const [added, setAdded] = useState<Store[]>([]);
  const all = [...stores, ...added.filter((a) => !stores.some((s) => s.id === a.id))];
  const finish = () => {
    const name = typed?.replace(/\s+/g, " ").trim() ?? "";
    setTyped(null);
    if (!name) return;
    const same = all.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const store = same ?? { id: newId(), name };
    if (!same) {
      setAdded([...added, store]);
      onNew(store);
    }
    if (!value.includes(store.id)) onChange(toggleStore(value, store.id));
  };
  return (
    <div className={big ? undefined : "field"} role="group" aria-label="Gibt es bei">
      {!big && <span>Gibt es bei</span>}
      <div className={big ? "store-grid" : "pills"}>
        {all.map((s) => (
          <button key={s.id} type="button" className={value.includes(s.id) ? "on" : ""} aria-pressed={value.includes(s.id)} onClick={() => onChange(toggleStore(value, s.id))}>
            {big && <i className={`bi ${value.includes(s.id) ? "bi-check-circle-fill" : "bi-shop"}`} />}
            {s.name}
          </button>
        ))}
        {typed === null ? (
          <button type="button" className="new" aria-label="Neuer Laden" onClick={() => setTyped("")}>
            <i className="bi bi-plus-lg" /> {big ? "Neuer Laden" : "Neu"}
          </button>
        ) : (
          <input
            aria-label="Name des neuen Ladens"
            placeholder="Name des Ladens"
            maxLength={80}
            autoFocus
            autoCapitalize="words"
            enterKeyHint="done"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={finish}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.currentTarget.blur();
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Zeigt die Läden eines Artikels, Antippen öffnet die Auswahl. */
export function StoreButton({ name, value, stores, onChange, onNew }: { name: string; value: string[]; stores: Store[]; onChange: (ids: string[]) => void; onNew: (store: Store) => void }) {
  const [picked, setPicked] = useState<string[] | null>(null);
  const close = () => setPicked(null);
  return (
    <>
      <button type="button" className="inline-input store-btn" onClick={() => setPicked(value)}>
        <i className="bi bi-shop" />
        <span>{storeNames(value, stores).join(", ") || "Laden wählen"}</span>
        <i className="bi bi-chevron-down" />
      </button>
      {picked && (
        <Dialog title={name || "Läden"} small onClose={close}>
          <StorePicker value={picked} stores={stores} onChange={setPicked} onNew={onNew} />
          <div className="actions">
            <button type="button" className="btn" onClick={close}>
              Abbrechen
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={picked.length === 0}
              onClick={() => {
                close();
                onChange(picked);
              }}
            >
              Übernehmen
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export interface StoreCard {
  name: string;
  /** Steht klein über dem Namen, z. B. „Haushalt“ oder die Menge. */
  note: string;
}

/**
 * Artikel Karte für Karte einem oder mehreren Läden zuordnen. Weiter geht es erst mit mindestens einem Laden,
 * mit `skip` gibt es zusätzlich „Später“. `onPick` kommt nach jeder Karte, `onFinish` nach der letzten.
 */
export function StoreCards({ cards, stores, finish, cancel, skip, onNewStore, onPick, onFinish, onCancel }: { cards: StoreCard[]; stores: Store[]; /** Text des Knopfs auf der letzten Karte. */ finish: string; cancel?: string; skip?: boolean; onNewStore: (store: Store) => void; onPick?: (item: { name: string; stores: string[] }) => void; onFinish: (items: { name: string; stores: string[] }[]) => void; onCancel?: () => void }) {
  const [index, setIndex] = useState(0);
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [index]);
  const card = cards[index];
  const value = picks[card.name] ?? [];
  const last = index === cards.length - 1;
  const next = () => {
    if (last) onFinish(cards.flatMap((c) => (picks[c.name]?.length ? [{ name: c.name, stores: picks[c.name] }] : [])));
    else setIndex(index + 1);
  };
  return (
    <>
      {cards.length > 1 && (
        <div className="cards-progress">
          <b>
            {index + 1} von {cards.length}
          </b>
          <span>noch {cards.length - index - 1}</span>
          <progress max={cards.length} value={index + 1} aria-label="Fortschritt" />
        </div>
      )}
      <div className="shop store-card">
        <small>{card.note}</small>
        <h2>{card.name}</h2>
        <p>Wo kauft ihr das? Mehrere gehen.</p>
        <StorePicker key={card.name} big value={value} stores={stores} onChange={(ids) => setPicks({ ...picks, [card.name]: ids })} onNew={onNewStore} />
      </div>
      <button
        type="button"
        className="btn primary wide"
        disabled={value.length === 0}
        onClick={() => {
          onPick?.({ name: card.name, stores: value });
          next();
        }}
      >
        {last ? finish : "Weiter"} <i className={`bi ${last ? "bi-check-lg" : "bi-arrow-right"}`} />
      </button>
      <div className="cards-more">
        {index > 0 && (
          <button type="button" className="btn" onClick={() => setIndex(index - 1)}>
            <i className="bi bi-arrow-left" /> Zurück
          </button>
        )}
        {skip && (
          <button type="button" className="btn" onClick={next}>
            Später
          </button>
        )}
        {cancel && (
          <button type="button" className="btn" onClick={onCancel}>
            {cancel}
          </button>
        )}
      </div>
    </>
  );
}

const qtyText = (qty: number | null | undefined) => (qty === null || qty === undefined ? "" : String(qty).replace(".", ","));

/**
 * Artikel bearbeiten. Mit `nameEditable` (Haushalt, Lebensmittel) auch der Name, sonst nur Menge und Einheit.
 * Ohne `onDelete` gibt es keinen Löschen-Knopf.
 */
export function ItemDialog({
  title,
  item,
  nameEditable,
  suggestions,
  stores,
  onNewStore,
  onSave,
  onDelete,
  onClose,
}: {
  title: string;
  item: { name: string; qty?: number | null; unit?: string };
  nameEditable: boolean;
  suggestions: Suggestion[];
  stores: Store[];
  onNewStore: (store: Store) => void;
  onSave: (item: ItemInput, stores: string[]) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [qty, setQty] = useState(qtyText(item.qty));
  const [unit, setUnit] = useState(item.unit ?? "");
  const [picked, setPicked] = useState<string[] | null>(null);
  // Beim Umbenennen behält der Artikel seine Läden, außer der neue Name hat schon welche
  const known = storesFor(name, suggestions);
  const itemStores = picked ?? (known.length ? known : storesFor(item.name, suggestions));
  const parsed = parseQty(qty);
  const valid = name.trim() !== "" && !Number.isNaN(parsed) && itemStores.length > 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) onSave({ name: name.trim(), qty: parsed, unit: parsed === null && unit === "Stück" ? "" : unit }, itemStores);
  };
  return (
    <Dialog title={title} small onClose={onClose}>
      <form onSubmit={submit}>
        {nameEditable && (
          <label className="field">
            <span>Name</span>
            <NameField
              value={name}
              suggestions={suggestions.filter((s) => s.name !== item.name)}
              onChange={setName}
              onPick={(s) => !unit && setUnit(s.unit)}
            />
          </label>
        )}
        <QtyFields qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />
        <StorePicker value={itemStores} stores={stores} onChange={setPicked} onNew={onNewStore} />
        <div className="actions">
          {onDelete && (
            <button type="button" className="btn danger" onClick={onDelete} style={{ marginRight: "auto" }}>
              Löschen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary" disabled={!valid}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Menge auf der Einkaufsliste anpassen, z. B. nach dem Blick in den Vorrat: Minus/Plus in sinnvollen Stufen
 * (50 g, 0,1 kg, 1 Stück) oder die Zahl direkt eintippen. Bei 0 wird aus „Speichern“ „Entfernen“.
 * Die Einheit lässt sich nur bei einer einzelnen Zeile ändern, eine Sammelzeile aus mehreren Rezepten behält ihre.
 */
export function AmountDialog({
  item,
  onSave,
  onClose,
}: {
  item: { name: string; qty: number | null; unit: string; ids: string[]; origins: string[] };
  /** `qty` null heißt entfernen. */
  onSave: (qty: number | null, unit: string) => void;
  onClose: () => void;
}) {
  const [qty, setQty] = useState(qtyText(item.qty));
  const [unit, setUnit] = useState(item.unit);
  const parsed = /^0+([.,]0*)?$/.test(qty.trim()) ? 0 : parseQty(qty);
  // Leer geht nur bei Artikeln ohne Menge (z. B. „Brot“), sonst heißt weg „0“ bzw. „Entfernen“
  const invalid = Number.isNaN(parsed) || (parsed === null && item.qty !== null);
  const remove = parsed === 0;
  const step = (dir: 1 | -1) => setQty(qtyText(stepQty(invalid ? item.qty : parsed, unit, dir)));
  const before = formatQty(item.qty, item.unit);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    if (parsed === null) return onClose();
    onSave(remove ? null : parsed, unit);
  };
  const stepLabel = formatQty(qtyStep(unit), unit) || "1";
  return (
    <Dialog title={item.name} small onClose={onClose}>
      <form onSubmit={submit}>
        {(item.origins.length > 0 || before) && (
          <p className="amount-from">
            {before && <span className="mono">Auf der Liste: {before}</span>}
            {item.origins.length > 0 && <span>{item.origins.join(", ")}</span>}
          </p>
        )}
        <div className="amount">
          <button type="button" className="amount-step" aria-label={`${stepLabel} weniger`} onClick={() => step(-1)} disabled={!invalid && !parsed}>
            <i className="bi bi-dash-lg" />
          </button>
          <label className="amount-value">
            <input
              inputMode="decimal"
              enterKeyHint="done"
              aria-label="Menge"
              aria-invalid={invalid}
              placeholder="–"
              value={qty}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setQty(e.target.value)}
            />
            {item.ids.length === 1 ? (
              <select aria-label="Einheit" value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option value="">–</option>
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            ) : (
              unit && <span className="amount-unit">{unit}</span>
            )}
          </label>
          <button type="button" className="amount-step" aria-label={`${stepLabel} mehr`} onClick={() => step(1)}>
            <i className="bi bi-plus-lg" />
          </button>
        </div>
        <div className="actions">
          {!remove && (
            <button type="button" className="btn danger" onClick={() => onSave(null, unit)} style={{ marginRight: "auto" }}>
              Entfernen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className={`btn ${remove ? "danger" : "primary"}`} disabled={invalid}>
            {remove ? "Entfernen" : "Speichern"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
