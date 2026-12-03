import { useState, type FormEvent } from "react";

import { Dialog } from "../todo/dialogs";
import type { Category, ItemInput } from "./api";
import { OTHER_CATEGORY, UNITS, matchSuggestions, parseQty, parseQuick, type Suggestion } from "./logic";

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
}: {
  placeholder: string;
  suggestions: Suggestion[];
  onAdd: (item: ItemInput) => void;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const parsed = parseQuick(text);
  const items = focused ? matchSuggestions(parsed.name, suggestions) : [];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const item = parseQuick(text);
    if (!item.name || Number.isNaN(item.qty)) return;
    onAdd(item);
    setText("");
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
          onBlur={() => setFocused(false)}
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

const qtyText = (qty: number | null | undefined) => (qty === null || qty === undefined ? "" : String(qty).replace(".", ","));

/** Auswahl der Ladenkategorie. */
export function CategoryField({ value, categories, onChange }: { value: string; categories: Category[]; onChange: (key: string) => void }) {
  return (
    <label className="field">
      <span>Kategorie im Laden</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {categories.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Artikel bearbeiten. Mit `nameEditable` (Haushalt, Lebensmittel) auch der Name, sonst nur Menge und Einheit.
 * Mit `qtyEditable={false}` (Zeilen aus Rezepten, Sammelzeilen) keine Menge. Mit `categories` auch die Ladenkategorie,
 * die gewählte Kategorie kommt als zweites Argument von `onSave`. Ohne `onDelete` gibt es keinen Löschen-Knopf.
 */
export function ItemDialog({
  title,
  item,
  nameEditable,
  qtyEditable = true,
  suggestions,
  categories,
  onSave,
  onDelete,
  onClose,
}: {
  title: string;
  item: { name: string; qty?: number | null; unit?: string; category?: string };
  nameEditable: boolean;
  qtyEditable?: boolean;
  suggestions: Suggestion[];
  categories?: Category[];
  onSave: (item: ItemInput, category: string | undefined) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(item.name);
  const [qty, setQty] = useState(qtyText(item.qty));
  const [unit, setUnit] = useState(item.unit ?? "");
  const [category, setCategory] = useState(item.category ?? OTHER_CATEGORY);
  const parsed = parseQty(qty);
  const valid = name.trim() !== "" && !Number.isNaN(parsed);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) onSave({ name: name.trim(), qty: parsed, unit: parsed === null && unit === "Stück" ? "" : unit }, categories ? category : undefined);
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
        {qtyEditable && <QtyFields qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />}
        {categories && categories.length > 0 && <CategoryField value={category} categories={categories} onChange={setCategory} />}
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
