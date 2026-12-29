import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type {
  EinkaufApi,
  Group,
  ItemInput,
  ListKind,
  Staple,
  State,
  Store,
} from "./api";
import {
  articles,
  byName,
  categoryFor,
  einkaufRoute,
  formatQty,
  groupByStore,
  norm,
  routeHash,
  sectionsByCategory,
  storeChanges,
  storeNames,
  storesFor,
  storesOf,
  type Article,
  type EinkaufView,
  type Route,
} from "./logic";
import {
  CookView,
  DinnerView,
  ImportView,
  RecipeEditor,
  SwipeView,
} from "./dinner";
import { EinkaufStore, newId, type Op } from "./offline";
import { AddLink, ASSIGN, ShopsView, shopTitle } from "./laeden";
import { AmountDialog, ItemDialog, QuickAdd, StoreButton, StoreCards } from "./parts";
import "./einkauf.css";
import { EmptyState, Skeleton } from "../ui";
import { darf, type Bereich } from "../rechte";
import type { TodoApi } from "../todo/api";
import { KontoEinfach } from "../todo/Konto";

type MenuView = Exclude<EinkaufView, "kochen" | "rezept" | "einstellungen">;

const VIEWS: { view: MenuView; label: string; icon: string }[] = [
  { view: "liste", label: "Einkaufsliste", icon: "bi-cart3" },
  { view: "dinner", label: "Family Dinner", icon: "bi-egg-fried" },
  { view: "swipe", label: "Was essen wir?", icon: "bi-shuffle" },
  { view: "haushalt", label: "Haushalt", icon: "bi-house" },
  { view: "lebensmittel", label: "Lebensmittel", icon: "bi-basket" },
  { view: "laeden", label: "Läden", icon: "bi-shop" },
];

/** Bereich aus rollen.json je Ansicht. Kochansicht und Rezepte gehören zu Family Dinner, Einstellungen hat jedes Konto. */
const VIEW_RIGHTS: Record<EinkaufView, Bereich | null> = {
  liste: "einkauf",
  dinner: "dinner",
  swipe: "dinner",
  kochen: "dinner",
  rezept: "dinner",
  haushalt: "vorrat",
  lebensmittel: "vorrat",
  laeden: "einkauf",
  einstellungen: null,
};

const darfSehen = (view: EinkaufView) => {
  const recht = VIEW_RIGHTS[view];
  return recht === null || darf(recht);
};
const menuViews = () => VIEWS.filter((v) => darfSehen(v.view));

/** Ansicht aus dem Hash; eine gesperrte zeigt die erste erlaubte. */
function allowedRoute(hash: string): Route {
  const route = einkaufRoute(hash);
  return darfSehen(route.view)
    ? route
    : { view: menuViews()[0]?.view ?? "liste" };
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    allowedRoute(window.location.hash),
  );
  useEffect(() => {
    const onHash = () => setRoute(allowedRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

/** Stand mit Offline-Speicher, siehe offline.ts. */
function useEinkauf(api: EinkaufApi) {
  const [store] = useState(() => new EinkaufStore(api));
  useEffect(() => store.start(), [store]);
  return { store, ...useSyncExternalStore(store.subscribe, store.getView) };
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Hinweis ohne Netz: welcher Stand zu sehen ist und was noch nachgeschickt wird. */
function OfflineHint({
  pending,
  savedAt,
}: {
  pending: number;
  savedAt: string | null;
}) {
  const parts = ["Offline"];
  if (savedAt) parts.push(`Stand ${time(savedAt)}`);
  if (pending)
    parts.push(
      pending === 1
        ? "1 Änderung wird nachgeschickt"
        : `${pending} Änderungen werden nachgeschickt`,
    );
  return (
    <div className="banner offline">
      <i className="bi bi-wifi-off" />
      <span>{parts.join(" · ")}</span>
    </div>
  );
}

type Part = NonNullable<Group["parts"]>[number];

function partIcon(p: Part): string {
  if (p.kind === "meal") return "bi-egg-fried";
  if (p.kind === "staple") return p.label === "Haushalt" ? "bi-house" : "bi-basket";
  return "bi-pencil";
}

function GroupRow({
  group,
  done,
  shopId,
  stores,
  onCheck,
  onEdit,
  onStores,
  onNewStore,
}: {
  group: Group;
  done: boolean;
  /** Laden, unter dem die Zeile gerade steht. Die anderen stehen als Hinweis dabei. */
  shopId?: string;
  stores: Store[];
  onCheck: () => void;
  onEdit: () => void;
  onStores: (ids: string[]) => void;
  onNewStore: (store: Store) => void;
}) {
  const [open, setOpen] = useState(false);
  const qty = formatQty(group.qty, group.unit);
  const others = done
    ? []
    : storeNames(storesOf(group).filter((id) => id !== shopId), stores);
  const origins = [...group.origins, ...(others.length ? [`auch bei ${others.join(", ")}`] : [])];
  return (
    <div className={`row item-row${done ? " checked" : ""}${open ? " open" : ""}`}>
      <button
        type="button"
        className="check"
        aria-label={done ? "Nicht gekauft" : "Gekauft"}
        onClick={onCheck}
      >
        <i className="bi bi-check" />
      </button>
      <div className="row-main">
        <button
          type="button"
          className="row-line"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={`${group.name}${qty ? `, ${qty}` : ""}: Herkunft zeigen`}
        >
          <span className="name">
            {group.name}
            {origins.length > 0 && (
              <span className="origin">{origins.join(", ")}</span>
            )}
          </span>
          {qty && <span className="mono qty">{qty}</span>}
        </button>
        {open && (
          <div className="parts">
            <ul>
              {group.parts?.map((p) => (
                <li key={`${p.kind}|${p.label}`}>
                  <i className={`bi ${partIcon(p)}`} />
                  <span>
                    {p.label}
                    {p.times > 1 && ` (${p.times}×)`}
                  </span>
                  <span className="mono">{formatQty(p.qty, group.unit)}</span>
                </li>
              ))}
            </ul>
            <div className="parts-actions">
              <StoreButton
                name={group.name}
                value={storesOf(group)}
                stores={stores}
                onChange={onStores}
                onNew={onNewStore}
              />
              <button type="button" className="btn" onClick={onEdit}>
                <i className="bi bi-pencil" /> Menge ändern
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const UNDO_MS = 5000;

interface Undo {
  seq: number;
  label: string;
  undo: () => void;
}

/**
 * Rückgängig nach Abhaken und Abschließen, 5 Sekunden lang. Abhaken geht sofort raus und wird bei Bedarf
 * zurückgedreht. „Einkauf abschließen“ löscht endgültig, darum wartet es die 5 Sekunden ab (beim Verlassen sofort).
 */
function useUndo(store: EinkaufStore) {
  const [undo, setUndo] = useState<Undo | null>(null);
  const [finishing, setFinishing] = useState<string[]>([]);
  const pending = useRef<{
    ids: string[];
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const seq = useRef(0);

  const commitFinish = () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    void store.push({ type: "finish", ids: p.ids });
    setFinishing([]);
  };
  const commitRef = useRef(commitFinish);
  commitRef.current = commitFinish;

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(
      () => setUndo((u) => (u?.seq === undo.seq ? null : u)),
      UNDO_MS,
    );
    return () => clearTimeout(timer);
  }, [undo]);
  // Beim Verlassen der Liste oder Schließen der App nichts verlieren
  useEffect(() => {
    const flush = () => commitRef.current();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const show = (label: string, revert: () => void) =>
    setUndo({ seq: ++seq.current, label, undo: revert });

  return {
    undo,
    finishing,
    check(g: Group) {
      commitFinish();
      void store.push({ type: "check", ids: g.ids, done: !g.done });
      show(
        g.done ? `${g.name} wieder offen` : `${g.name} im Wagen`,
        () => void store.push({ type: "check", ids: g.ids, done: g.done }),
      );
    },
    /** Artikel im Laden dazunehmen, `back` nimmt ihn wieder herunter. */
    add(name: string, op: Op, back: Op) {
      commitFinish();
      void store.push(op);
      show(`${name} auf der Liste`, () => void store.push(back));
    },
    finish(ids: string[]) {
      commitFinish();
      setFinishing(ids);
      pending.current = {
        ids,
        timer: setTimeout(() => commitRef.current(), UNDO_MS),
      };
      show("Einkauf abgeschlossen", () => {
        if (pending.current) clearTimeout(pending.current.timer);
        pending.current = null;
        setFinishing([]);
      });
    },
    run() {
      undo?.undo();
      setUndo(null);
    },
    close() {
      commitFinish();
      setUndo(null);
    },
  };
}

function UndoBar({ undo, onUndo, onClose }: { undo: Undo | null; onUndo: () => void; onClose: () => void }) {
  if (!undo) return null;
  return (
    <div
      className="toast run"
      key={undo.seq}
      role="status"
      style={{ ["--toast-ms" as string]: `${UNDO_MS}ms` }}
    >
      <span className="undo-text">{undo.label}</span>
      <button type="button" className="undo-x" aria-label="Schließen" onClick={onClose}>
        <i className="bi bi-x-lg" />
      </button>
      <button type="button" className="undo-btn" onClick={onUndo}>
        Rückgängig
      </button>
      <span className="toast-bar" />
    </div>
  );
}

/** Artikel, den es im Laden gibt und der noch nicht auf der Einkaufsliste steht. */
function OfferRow({ name, qty, onAdd }: { name: string; qty: string; onAdd: () => void }) {
  return (
    <button type="button" className="row item-row offer" aria-label={`${name} auf die Einkaufsliste`} onClick={onAdd}>
      <span className="plus">
        <i className="bi bi-plus-lg" />
      </span>
      <span className="name">{name}</span>
      {qty && <span className="mono qty">{qty}</span>}
    </button>
  );
}

/** Reiter der Einkaufsliste: alle Läden mit der Zahl ihrer offenen Zeilen. */
function StoreTabs({ shop, stores, open }: { shop?: Store; stores: Store[]; open: Group[] }) {
  const active = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shop?.id]);
  const tab = (count: number, s?: Store) => (
    <a
      key={s?.id ?? ""}
      ref={s?.id === shop?.id ? active : undefined}
      className={s?.id === shop?.id ? "on" : ""}
      aria-current={s?.id === shop?.id ? "page" : undefined}
      href={routeHash({ view: "liste", id: s?.id })}
    >
      {s?.name ?? "Alle"} {count > 0 && <small>{count}</small>}
    </a>
  );
  return (
    <nav className="pills scroll" aria-label="Läden">
      {tab(open.length)}
      {stores.map((s) => tab(open.filter((g) => storesOf(g).includes(s.id)).length, s))}
    </nav>
  );
}

/** Die Einkaufsliste. Mit `shop` nur dieser Laden, mit `here` („Ich bin hier“) darüber, was es dort sonst noch gibt. */
function ListView({
  shop,
  here,
  state,
  store,
  api,
}: {
  shop?: Store;
  here: boolean;
  state: State;
  store: EinkaufStore;
  api: EinkaufApi;
}) {
  const [editing, setEditing] = useState<Group | null>(null);
  // Neuer Artikel, für den noch ein Laden fehlt
  const [asking, setAsking] = useState<ItemInput | null>(null);
  const undo = useUndo(store);
  const categories = state.categories ?? [];
  const stores = state.stores ?? [];
  const list = shop
    ? state.list.filter((g) => storesOf(g).includes(shop.id))
    : state.list;
  const open = list.filter((g) => !g.done);
  const byStore = shop ? [{ ...shop, items: open }] : groupByStore(open, stores);
  const listed = new Set(state.list.map((g) => norm(g.name)));
  const offers = shop && here
    ? articles(state).filter((a) => storesOf(a).includes(shop.id) && !listed.has(norm(a.name)))
    : [];
  // Während „Einkauf abschließen“ noch zurückgenommen werden kann, ist der Wagen schon leer
  const done = list
    .filter((g) => g.done && !g.ids.every((id) => undo.finishing.includes(id)))
    .sort(byName);

  const check = (g: Group) => undo.check(g);
  const row = (g: Group, done = false, shopId?: string) => (
    <GroupRow
      key={g.key}
      group={g}
      done={done}
      shopId={shopId}
      stores={stores}
      onCheck={() => check(g)}
      onEdit={() => setEditing(g)}
      onStores={(ids) =>
        void store.push({ type: "stores", name: g.name, stores: ids })
      }
      onNewStore={(s) => void store.run(() => api.saveStore(s))}
    />
  );

  const offer = (a: Article) => {
    const staple = state.staples.find((s) => norm(s.name) === norm(a.name));
    const line = newId();
    const add = () =>
      staple
        ? undo.add(
            a.name,
            { type: "staple", id: staple.id, open: true, line },
            { type: "staple", id: staple.id, open: false, line },
          )
        : undo.add(
            a.name,
            { type: "add", id: line, item: { name: a.name, qty: null, unit: "" } },
            { type: "adjust", ids: [line], qty: null, unit: "" },
          );
    return (
      <OfferRow key={a.name} name={a.name} qty={formatQty(staple?.qty, staple?.unit)} onAdd={add} />
    );
  };
  // Überschriften der Ladenkategorien lohnen erst bei einem bunten Einkauf, etwa im Supermarkt
  const rows = <T extends { name: string; category?: string }>(
    items: T[],
    render: (item: T) => ReactNode,
  ) => {
    const sections = sectionsByCategory(items, categories);
    return sections.length <= 3 ? (
      <div className="list">{[...items].sort(byName).map(render)}</div>
    ) : (
      sections.map((section) => (
        <section
          key={section.key}
          className="category"
          aria-label={section.label}
        >
          <div className="section-head category-head">
            <span>{section.label}</span>
            <span className="mono muted">{section.items.length}</span>
            <span className="rule" />
          </div>
          <div className="list">{section.items.map(render)}</div>
        </section>
      ))
    );
  };
  const storeHead = (icon: string, text: string) => (
    <h2 className="store-head">
      <i className={`bi ${icon}`} />
      {text}
    </h2>
  );

  const add = (item: ItemInput) =>
    void store.push({ type: "add", id: newId(), item });

  if (asking)
    return (
      <StoreCards
        cards={[{ name: asking.name, note: formatQty(asking.qty, asking.unit) || "Neuer Artikel" }]}
        stores={stores}
        finish="Auf die Liste"
        cancel="Abbrechen"
        onNewStore={(s) => void store.run(() => api.saveStore(s))}
        onFinish={([item]) => {
          setAsking(null);
          void store.push({ type: "stores", ...item });
          add(asking);
        }}
        onCancel={() => setAsking(null)}
      />
    );

  return (
    <>
      <StoreTabs shop={shop} stores={stores} open={state.list.filter((g) => !g.done)} />
      {!shop && (
        <QuickAdd
          placeholder="Artikel: 3 Eier, Quark 200 g"
          suggestions={state.suggestions}
          onAdd={(item) =>
            storesFor(item.name, state.suggestions).length ? add(item) : setAsking(item)
          }
        />
      )}
      {shop && (
        <a
          className={`btn wide here${here ? "" : " primary"}`}
          href={routeHash({ view: "liste", id: shop.id, sub: here ? undefined : "hier" })}
          aria-label={here ? `Du bist bei ${shop.name}, beenden` : undefined}
        >
          <i className="bi bi-geo-alt-fill" />
          {here ? `Du bist bei ${shop.name}` : "Ich bin hier"}
          {here && <i className="bi bi-x-lg" />}
        </a>
      )}
      {shop && !here && list.length === 0 && (
        <div className="empty">Nichts von {shop.name} auf der Liste</div>
      )}
      {shop && here && offers.length > 0 && (
        <>
          {storeHead("bi-shop", "Braucht ihr noch etwas?")}
          {rows(offers, offer)}
        </>
      )}
      {shop && here && offers.length === 0 && (
        <>
          <p className="hint">Mehr Artikel kennt Quarto bei {shop.name} nicht.</p>
          <AddLink shop={shop} />
        </>
      )}
      <div className="list">
        {!shop && state.list.length === 0 && (
          <EmptyState
            icon="bi-cart-check"
            title="Die Liste ist leer"
            text={
              state.meals.length > 0
                ? "Alles eingekauft. Fehlt noch etwas für die Woche?"
                : "Noch kein Essen für diese Woche geplant."
            }
          >
            <a href={routeHash({ view: "dinner" })}>
              <i className="bi bi-egg-fried" /> Essen planen
            </a>
            <a href={routeHash({ view: "swipe" })}>
              <i className="bi bi-shuffle" /> Was essen wir?
            </a>
            {darf("vorrat") && (
              <>
                <a href={routeHash({ view: "haushalt" })}>
                  <i className="bi bi-house" /> Haushalt
                </a>
                <a href={routeHash({ view: "lebensmittel" })}>
                  <i className="bi bi-basket" /> Lebensmittel
                </a>
              </>
            )}
          </EmptyState>
        )}
      </div>
      {byStore.map((s) => (
        <Fragment key={s.id}>
          {!shop && storeHead("bi-shop", s.name)}
          {!s.id && (
            <a className="btn wide" href={routeHash(ASSIGN)}>
              Läden zuordnen
            </a>
          )}
          {here && open.length > 0 && storeHead("bi-cart3", "Auf der Liste")}
          {rows(s.items, (g) => row(g, false, s.id))}
        </Fragment>
      ))}
      {done.length > 0 && (
        <>
          <div className="section-head">
            <span>Im Wagen</span>
            <span className="mono muted">{done.length}</span>
            <span className="rule" />
          </div>
          <div className="list">
            {done.map((g) => row(g, true))}
          </div>
          <button
            type="button"
            className="btn primary finish"
            onClick={() => undo.finish(done.flatMap((g) => g.ids))}
          >
            <i className="bi bi-bag-check" />
            Einkauf abschließen
          </button>
        </>
      )}
      <UndoBar undo={undo.undo} onUndo={undo.run} onClose={undo.close} />
      {editing && (
        <AmountDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSave={(qty, unit) => {
            setEditing(null);
            void store.push({ type: "adjust", ids: editing.ids, qty, unit });
          }}
        />
      )}
    </>
  );
}

function StapleView({
  kind,
  state,
  store,
  api,
}: {
  kind: ListKind;
  state: State;
  store: EinkaufStore;
  api: EinkaufApi;
}) {
  const [editing, setEditing] = useState<Staple | null>(null);
  // Neuer Artikel, für den noch ein Laden fehlt
  const [asking, setAsking] = useState<ItemInput | null>(null);
  const run = store.run;
  const staples = state.staples.filter((s) => s.list === kind);
  const sections = sectionsByCategory(
    staples.map((s) => ({
      ...s,
      category: categoryFor(s.name, state.suggestions),
    })),
    state.categories ?? [],
  );

  const toggle = (s: Staple) =>
    void store.push({ type: "staple", id: s.id, open: !s.open, line: newId() });

  if (asking)
    return (
      <StoreCards
        cards={[{ name: asking.name, note: formatQty(asking.qty, asking.unit) || "Neuer Artikel" }]}
        stores={state.stores ?? []}
        finish="Speichern"
        cancel="Abbrechen"
        onNewStore={(s) => void run(() => api.saveStore(s))}
        onFinish={(items) => {
          setAsking(null);
          void run(async () => {
            await api.saveItemStores(items);
            return api.addStaple(kind, asking);
          });
        }}
        onCancel={() => setAsking(null)}
      />
    );

  return (
    <>
      <p className="hint">
        Abhaken setzt den Artikel auf die Einkaufsliste. Nach dem Einkauf ist
        das Häkchen wieder leer.
      </p>
      {staples.length === 0 && (
        <div className="list">
          <div className="empty">Noch keine Artikel</div>
        </div>
      )}
      {sections.map((section) => (
        <section
          key={section.key}
          className="category"
          aria-label={section.label}
        >
          <div className="section-head category-head">
            <span>{section.label}</span>
            <span className="mono muted">{section.items.length}</span>
            <span className="rule" />
          </div>
          <div className="list">
            {section.items.map((s) => {
              const qty = formatQty(s.qty, s.unit);
              return (
                <div
                  key={s.id}
                  className={`row item-row${s.open ? " checked staple-on" : ""}`}
                >
                  <button
                    type="button"
                    className="check"
                    aria-label={
                      s.open ? "Von der Liste nehmen" : "Auf die Liste"
                    }
                    onClick={() => toggle(s)}
                  >
                    <i className="bi bi-check" />
                  </button>
                  <div className="row-main">
                    <button
                      type="button"
                      className="row-line"
                      onClick={() => setEditing(s)}
                    >
                      <span className="name">{s.name}</span>
                      {qty && <span className="mono qty">{qty}</span>}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <QuickAdd
        placeholder={
          kind === "haushalt" ? "Neu: Klopapier 1 Packung" : "Neu: Milch 2 l"
        }
        suggestions={state.suggestions}
        onAdd={(item) =>
          storesFor(item.name, state.suggestions).length
            ? void run(() => api.addStaple(kind, item))
            : setAsking(item)
        }
      />
      {editing && (
        <ItemDialog
          title="Artikel bearbeiten"
          item={editing}
          nameEditable
          suggestions={state.suggestions}
          stores={state.stores ?? []}
          onNewStore={(s) => void run(() => api.saveStore(s))}
          onClose={() => setEditing(null)}
          onSave={(item, stores) => {
            setEditing(null);
            const changes = storeChanges(
              [{ name: item.name, stores }],
              state.suggestions,
            );
            void run(async () => {
              if (changes.length) await api.saveItemStores(changes);
              return api.editStaple(editing.id, kind, item);
            });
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
  const openStaples = (kind: ListKind) =>
    state.staples.filter((s) => s.list === kind && s.open).length;
  return {
    liste: state.list.filter((g) => !g.done).length,
    haushalt: openStaples("haushalt"),
    lebensmittel: openStaples("lebensmittel"),
    dinner: state.meals.length,
  };
}

export function Einkauf({ api, todoApi, nav, brand }: { api: EinkaufApi; todoApi: TodoApi; nav?: ReactNode; brand?: ReactNode }) {
  const route = useRoute();
  const { store, state, error, offline, pending, savedAt } = useEinkauf(api);
  const run = store.run;
  const [menuOpen, setMenuOpen] = useState(false);
  // Kochansicht und Rezept gehören im Menü zu Family Dinner
  const sub = route.view === "kochen" || route.view === "rezept";
  const einstellungen = route.view === "einstellungen";
  const view =
    VIEWS.find((v) => v.view === (sub ? "dinner" : route.view)) ?? VIEWS[0];
  const count = counts(state);
  const recipeTitle =
    route.id === "neu"
      ? "Neues Essen"
      : route.id === "import"
        ? "Rezept importieren"
        : "Essen bearbeiten";
  const shop = state?.stores?.find((s) => s.id === route.id);
  const shopLabel = route.view === "laeden" ? shopTitle(route, shop) : view.label;
  const title = route.view === "rezept" ? recipeTitle : shopLabel;
  const headMeta = (): string | null => {
    const n = count[view.view];
    if (!n) return null;
    if (view.view === "liste") return `${n} offen`;
    // Family Dinner zählt in seinen Reitern
    if (view.view === "dinner") return null;
    return `${n} auf der Liste`;
  };

  const links = (onClick?: () => void) =>
    menuViews().map((v) => (
      <a
        key={v.view}
        className={`side-link${view.view === v.view && !einstellungen ? " active" : ""}`}
        href={routeHash({ view: v.view })}
        onClick={onClick}
      >
        <i className={`bi ${v.icon}`} />
        <span>{v.label}</span>
        <span className="count mono">{count[v.view] || ""}</span>
      </a>
    ));
  const einstellungenLink = (className: string, onClick?: () => void) => (
    <a
      className={`side-link ${className}${einstellungen ? " active" : ""}`}
      href={routeHash({ view: "einstellungen" })}
      onClick={onClick}
    >
      <i className="bi bi-gear" />
      <span>Einstellungen</span>
    </a>
  );

  return (
    <div className="app einkauf">
      <aside className="sidebar">
        {nav}
        <div className="side-section">Einkauf</div>
        <nav className="side-nav">{links()}</nav>
        {einstellungenLink("side-account")}
      </aside>

      <main className="main">
        <div className="content einkauf-content">
          <header className="topbar">
            <button
              type="button"
              className={`icon-btn${menuOpen ? " active" : ""}`}
              onClick={() => setMenuOpen(!menuOpen)}
              aria-label="Menü"
              aria-expanded={menuOpen}
            >
              <i className={`bi ${menuOpen ? "bi-x-lg" : "bi-list"}`} />
            </button>
            {brand}
          </header>
          {menuOpen && (
            <>
              <button
                type="button"
                className="menu-backdrop"
                aria-label="Menü schließen"
                onClick={() => setMenuOpen(false)}
              />
              <nav className="menu">
                {links(() => setMenuOpen(false))}
                {einstellungenLink("", () => setMenuOpen(false))}
              </nav>
            </>
          )}

          {route.view !== "kochen" && !einstellungen && (
            <div className="page-head">
              <h1>{title}</h1>
              {route.view !== "rezept" && headMeta() && (
                <span className="mono muted">{headMeta()}</span>
              )}
            </div>
          )}

          {offline && <OfflineHint pending={pending} savedAt={savedAt} />}
          {error && (
            <button
              type="button"
              className="banner warn"
              onClick={store.dismiss}
            >
              <i className="bi bi-exclamation-triangle" />
              <span>{error}</span>
            </button>
          )}
          {einstellungen && (
            <KontoEinfach api={todoApi} basis={routeHash({ view: "einstellungen" })} bereich="einkauf" />
          )}
          {!state && !error && !einstellungen && <Skeleton rows={6} />}
          {state && route.view === "liste" && (
            <ListView shop={shop} here={!!shop && route.sub === "hier"} state={state} store={store} api={api} />
          )}
          {state && route.view === "laeden" && (
            <ShopsView shop={shop} route={route} state={state} store={store} api={api} />
          )}
          {state && route.view === "dinner" && (
            <DinnerView state={state} run={run} api={api} />
          )}
          {state && route.view === "swipe" && (
            <SwipeView state={state} run={run} api={api} />
          )}
          {state && route.view === "rezept" && route.id === "import" && (
            <ImportView state={state} run={run} api={api} />
          )}
          {state &&
            route.view === "rezept" &&
            route.id &&
            route.id !== "import" && (
              <RecipeEditor
                key={route.id}
                id={route.id}
                state={state}
                run={run}
                api={api}
              />
            )}
          {state && route.view === "kochen" && route.id && (
            <CookView
              key={route.id}
              id={route.id}
              state={state}
              run={run}
              api={api}
            />
          )}
          {state &&
            (route.view === "haushalt" || route.view === "lebensmittel") && (
              <StapleView
                key={route.view}
                kind={route.view}
                state={state}
                store={store}
                api={api}
              />
            )}
        </div>
      </main>
    </div>
  );
}
