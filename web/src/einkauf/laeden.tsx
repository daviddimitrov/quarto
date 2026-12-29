/** Menüpunkt „Läden“: Übersicht mit „Ich bin hier“, Laden bearbeiten und Artikel hinzufügen. Die Ansicht im Laden selbst steckt in Einkauf.tsx (ListView). */
import { useEffect, useState } from "react";

import { Formular } from "../todo/dialogs";
import type { EinkaufApi, State, Store } from "./api";
import { allStores, articles, byName, norm, routeHash, sectionsByCategory, storeNames, storesOf, SUPERMARKET, toggleStore, type Article, type Route, type Source } from "./logic";
import { newId, type EinkaufStore } from "./offline";

/** Der Supermarkt hat die leere ID, in der Adresse heißt er „supermarkt“. */
const shopHash = (id: string, sub?: Route["sub"]) => routeHash({ view: "laeden", id: id || "supermarkt", sub });

export const shopFor = (route: Route, stores: Store[]): Store | undefined =>
  route.view === "laeden" ? allStores(stores).find((s) => (s.id || "supermarkt") === route.id) : undefined;

export const shopTitle = (shop: Store, sub: Route["sub"]) => (sub === "artikel" ? `Artikel für ${shop.name}` : shop.name);

const nameTaken = (name: string, id: string, stores: Store[]) =>
  [SUPERMARKET, ...stores.filter((s) => s.id !== id).map((s) => s.name)].some((n) => n.toLowerCase() === name.trim().toLowerCase());

const Taken = () => (
  <p className="small" role="alert">
    Diesen Laden gibt es schon.
  </p>
);

/** Zurück-Link jeder Unterseite. Sie beginnt oben, auch wenn die Seite davor gescrollt war. */
export function Back({ shop }: { shop?: Store }) {
  useEffect(() => window.scrollTo(0, 0), []);
  return (
    <a className="es-zurueck" href={shop ? shopHash(shop.id, "bearbeiten") : routeHash({ view: "laeden" })}>
      <i className="bi bi-chevron-left" /> {shop?.name ?? "Läden"}
    </a>
  );
}

export function AddLink({ shop }: { shop: Store }) {
  return (
    <a className="btn primary wide" href={shopHash(shop.id, "artikel")}>
      <i className="bi bi-plus-lg" /> Artikel hinzufügen
    </a>
  );
}

function NewStore({ stores, onSave, onClose }: { stores: Store[]; onSave: (store: Store) => Promise<unknown>; onClose: () => void }) {
  const [store, setStore] = useState<Store>({ id: newId(), name: "" });
  const taken = nameTaken(store.name, store.id, stores);
  return (
    <Formular title="Neuer Laden" gesperrt={!store.name.trim() || taken} onClose={onClose} onSave={() => onSave({ ...store, name: store.name.trim() })}>
      <label className="field">
        <span>Name</span>
        <input value={store.name} maxLength={80} placeholder="Feinkostladen" autoFocus autoCapitalize="words" onChange={(e) => setStore({ ...store, name: e.target.value })} />
      </label>
      {taken && <Taken />}
    </Formular>
  );
}

function Overview({ state, store, api }: { state: State; store: EinkaufStore; api: EinkaufApi }) {
  const [adding, setAdding] = useState(false);
  const stores = state.stores ?? [];
  const inShop = (items: { stores?: string[] }[], id: string) => items.filter((i) => storesOf(i).includes(id)).length;
  const open = state.list.filter((g) => !g.done);
  return (
    <>
      <div className="shops">
        {allStores(stores).map((s) => {
          const onList = inShop(open, s.id);
          return (
            <div key={s.id} className="shop">
              <a className="shop-head" href={shopHash(s.id, "bearbeiten")} aria-label={`${s.name} bearbeiten`}>
                <i className="bi bi-shop" />
                <span>
                  <b>{s.name}</b>
                  <small>
                    {inShop(state.suggestions, s.id)} Artikel{onList > 0 && `, ${onList} auf der Liste`}
                  </small>
                </span>
                <i className="bi bi-pencil" />
              </a>
              <a className="btn primary wide" href={shopHash(s.id)}>
                <i className="bi bi-geo-alt-fill" /> Ich bin hier
              </a>
            </div>
          );
        })}
      </div>
      <button type="button" className="ghost-btn wide" onClick={() => setAdding(true)}>
        <i className="bi bi-plus-lg" /> Neuer Laden
      </button>
      {adding && (
        <NewStore
          stores={stores}
          onClose={() => setAdding(false)}
          onSave={async (s) => {
            // Fehler zeigt der Dialog selbst, erst die fertige Antwort geht an den Stand
            const next = await api.saveStore(s);
            setAdding(false);
            void store.run(async () => next);
          }}
        />
      )}
    </>
  );
}

function EditShop({ shop, state, store, api }: { shop: Store; state: State; store: EinkaufStore; api: EinkaufApi }) {
  const [name, setName] = useState(shop.name);
  const stores = state.stores ?? [];
  const taken = nameTaken(name, shop.id, stores);
  const items = state.suggestions.filter((s) => storesOf(s).includes(shop.id)).sort(byName);
  const rename = () => {
    if (!name.trim()) return setName(shop.name);
    if (!taken && name.trim() !== shop.name) void store.run(() => api.saveStore({ id: shop.id, name: name.trim() }));
  };
  const remove = () => {
    if (!window.confirm(`${shop.name} löschen? Artikel, die es nur dort gibt, gehen zurück zum Supermarkt.`)) return;
    window.location.hash = routeHash({ view: "laeden" });
    void store.run(() => api.deleteStore(shop.id));
  };
  return (
    <>
      <Back />
      {shop.id && (
        <label className="field">
          <span>Name</span>
          <input value={name} maxLength={80} autoCapitalize="words" enterKeyHint="done" onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        </label>
      )}
      {shop.id && taken && <Taken />}
      {!shop.id && <p className="hint">Hier landet jeder Artikel, bis du einen anderen Laden wählst.</p>}
      <div className="section-head category-head">
        <span>Artikel</span>
        <span className="mono muted">{items.length}</span>
        <span className="rule" />
      </div>
      <AddLink shop={shop} />
      <div className="list">
        {items.map((s) => {
          const others = storeNames(storesOf(s).filter((id) => id !== shop.id), stores);
          return (
            <div key={s.name} className="row item-row">
              <div className="row-main shop-item">
                <span className="name">
                  {s.name}
                  {others.length > 0 && <span className="origin">auch bei {others.join(", ")}</span>}
                </span>
                {/* Nur im Supermarkt: Herausnehmen ginge ins Leere */}
                {(shop.id || others.length > 0) && (
                  <button type="button" className="icon-btn small" aria-label={`${s.name} entfernen`} onClick={() => void store.push({ type: "stores", name: s.name, stores: toggleStore(storesOf(s), shop.id) })}>
                    <i className="bi bi-x-lg" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {shop.id && (
        <button type="button" className="btn danger wide" onClick={remove}>
          Laden löschen
        </button>
      )}
    </>
  );
}

const FILTERS: { key: Source | ""; label: string }[] = [
  { key: "", label: "Alle" },
  { key: "haushalt", label: "Haushalt" },
  { key: "lebensmittel", label: "Lebensmittel" },
  { key: "rezept", label: "Rezepte" },
];

function AddArticles({ shop, state, store }: { shop: Store; state: State; store: EinkaufStore }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Source | "">("");
  const found = articles(state).filter((a) => norm(a.name).includes(norm(query)) && (!filter || a.sources.includes(filter)));
  const row = (a: Article) => {
    const ids = storesOf(a);
    const on = ids.includes(shop.id);
    return (
      <button
        key={a.name}
        type="button"
        role="checkbox"
        aria-checked={on}
        className={`row item-row pick${on ? " on" : ""}`}
        disabled={!shop.id && on && ids.length === 1}
        onClick={() => void store.push({ type: "stores", name: a.name, stores: toggleStore(ids, shop.id) })}
      >
        <span className="check">
          <i className="bi bi-check" />
        </span>
        <span className="name">
          {a.name}
          {a.origin && <span className="origin">{a.origin}</span>}
        </span>
      </button>
    );
  };
  return (
    <>
      <Back shop={shop} />
      <div className="quick">
        <i className="bi bi-search" />
        <input type="search" aria-label="Artikel suchen" placeholder="Artikel suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="pills scroll">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className={filter === f.key ? "on" : ""} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>
      {found.length === 0 && <div className="empty">Kein Artikel gefunden</div>}
      {sectionsByCategory(found, state.categories ?? []).map((section) => (
        <section key={section.key} className="category" aria-label={section.label}>
          <div className="section-head category-head">
            <span>{section.label}</span>
            <span className="mono muted">{section.items.length}</span>
            <span className="rule" />
          </div>
          <div className="list">{section.items.map(row)}</div>
        </section>
      ))}
    </>
  );
}

/** Alle Seiten unter „Läden“ außer „Ich bin hier“. */
export function ShopsView({ shop, sub, ...props }: { shop?: Store; sub: Route["sub"]; state: State; store: EinkaufStore; api: EinkaufApi }) {
  if (!shop) return <Overview {...props} />;
  return sub === "artikel" ? <AddArticles shop={shop} {...props} /> : <EditShop key={shop.id} shop={shop} {...props} />;
}
