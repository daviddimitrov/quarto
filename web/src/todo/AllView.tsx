import { useState, useSyncExternalStore } from "react";

import { dueGroups } from "./alle";
import { evergreenChips } from "./logic";
import { EvergreenRow, TaskRow, type MenuState, type RowHandlers } from "./rows";
import type { TodoStore } from "./store";
import type { Kontext, Task } from "./types";
import { Skeleton } from "../ui";

const EVERGREEN_INFO = (
  <>
    Dinge ohne Termin, die immer wieder anfallen.
    <br />
    Ein Tipp auf den Chip in <b>Heute</b> setzt eine Kopie auf heute, mit allen Unteraufgaben. Die bleibt, bis sie erledigt ist.
    <br />
    Antippen zum Bearbeiten und für Unteraufgaben.
    <br />
    <b>a:</b> vorn macht eine Arbeitsvorlage daraus, die nur Mo–Fr erscheint.
    <br />
    Mehrere mit Komma trennen.
  </>
);

const KONTEXTE: { key: Kontext; label: string }[] = [
  { key: "privat", label: "Privat" },
  { key: "arbeit", label: "Arbeit" },
];

/**
 * Alle: wiederkehrende Aufgaben eines Kontexts in der Reihenfolge des Servers (Fälligkeit, Priorität),
 * gruppiert in Überfällig, Heute, Zukünftig (eingeklappt) und Pausiert (Urlaub, Reise), darunter „Neue Aufgabe“, inaktive Serien und die Evergreens mit eigenem Eingabefeld.
 */
export function AllView({
  store,
  open,
  checking,
  h,
  onNew,
  onEdit,
  onMenu,
}: {
  store: TodoStore;
  open: Set<string>;
  checking: string | null;
  h: RowHandlers;
  onNew: () => void;
  onEdit: (id: string) => void;
  onMenu: (menu: MenuState) => void;
}) {
  const { all, allKontext, pending, today } = useSyncExternalStore(store.subscribe, store.getState);
  const [input, setInput] = useState("");
  const [info, setInfo] = useState(false);
  const [zukunft, setZukunft] = useState(false);
  // Kopien von Evergreens gehören zum Tag: sie stehen in Heute oder, verschoben, unter Einmalig
  const tasks = (all ?? []).filter((t) => !t.evergreen && !t.spontan);
  const evergreens = evergreenChips(
    (all ?? []).filter((t) => t.evergreen),
    today ?? [],
  );
  const done = pending?.action === "done" ? pending.ids : [];

  const inaktiv = tasks.filter((t) => t.inaktiv);
  const row = (t: Task) => (
    <TaskRow
      key={t.id}
      task={t}
      kind="all"
      open={open.has(String(t.id))}
      checking={checking === String(t.id)}
      pendingDone={done.includes(String(t.id))}
      h={h}
    />
  );

  return (
    <>
      <div className="seg seg-small" role="tablist" aria-label="Kontext">
        {KONTEXTE.map((k) => (
          <button key={k.key} type="button" className={allKontext === k.key ? "active" : ""} onClick={() => store.setAllKontext(k.key)}>
            {k.label}
          </button>
        ))}
      </div>

      <button type="button" className="quick" onClick={onNew}>
        <i className="bi bi-plus-lg" />
        <span>Neue Aufgabe</span>
        <kbd className="key-hint">N</kbd>
      </button>

      <section className="col-all">
        {all === null && (
          <div className="list">
            <Skeleton rows={8} />
          </div>
        )}
        {all !== null && tasks.length === inaktiv.length && <div className="empty">Keine Aufgaben</div>}
        {dueGroups(tasks.filter((t) => !t.inaktiv)).map((g) => {
          const faltbar = g.name === "Zukünftig";
          const offen = !faltbar || zukunft;
          const head = (
            <>
              <span>{g.name}</span>
              <span className="mono muted">{g.tasks.length}</span>
              <span className="rule" />
            </>
          );
          return (
            <section key={g.name} className={`due-group${offen ? "" : " collapsed"}`}>
              {faltbar ? (
                <button type="button" className="section-head" aria-expanded={offen} onClick={() => setZukunft(!zukunft)}>
                  {head}
                  <i className="bi bi-chevron-down chevron" />
                </button>
              ) : (
                <div className="section-head static">{head}</div>
              )}
              {offen && <div className="list">{g.tasks.map(row)}</div>}
            </section>
          );
        })}
        {inaktiv.length > 0 && (
          <section className="evergreens">
            <div className="section-head static">
              <span>Inaktiv</span>
              <span className="mono muted">{inaktiv.length}</span>
              <span className="rule" />
            </div>
            <div className="list">{inaktiv.map(row)}</div>
          </section>
        )}

        <section className="evergreens">
          <div className="section-head static">
            <span>Evergreens</span>
            <span className="mono muted">{evergreens.length || ""}</span>
            <span className="rule" />
          </div>
          <form
            className="quick dashed"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              store.addEvergreens(input);
              setInput("");
            }}
          >
            <i className="bi bi-plus-lg" />
            <input
              type="text"
              aria-label="Neuer Evergreen"
              placeholder="Evergreen: duschen, a: Onsite"
              enterKeyHint="done"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="button" className="info-btn" aria-label="Hilfe" onClick={() => setInfo(!info)}>
              <i className="bi bi-info-circle" />
            </button>
          </form>
          {info && (
            <button type="button" className="pop-inline" onClick={() => setInfo(false)}>
              {EVERGREEN_INFO}
            </button>
          )}
          <div className="list">
            {all !== null && evergreens.length === 0 && <div className="empty">Noch keine Evergreens</div>}
            {evergreens.map(({ task, used }) => (
              <EvergreenRow key={task.id} task={task} used={used} onOpen={onEdit} onMenu={onMenu} />
            ))}
          </div>
        </section>
      </section>
    </>
  );
}
