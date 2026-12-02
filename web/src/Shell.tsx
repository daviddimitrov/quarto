import { useEffect, useState } from "react";

import { AREAS, areaHash, LEGACY_TODO_URL, parseArea, type Area } from "./area";
import type { Api } from "./finanzen/api";
import { App as Finanzen } from "./finanzen/App";

/** Bereiche in der Seitenleiste (Mac). */
export function AreaNav({ area }: { area: Area }) {
  return (
    <>
      <div className="brand">
        <img src="/logo-64.png" alt="" width="18" height="18" />
        Quarto
      </div>
      <nav className="area-nav">
        {AREAS.map((a) => (
          <a key={a.key} href={areaHash(a.key)} className={`side-link ${area === a.key ? "active" : ""}`}>
            <i className={`bi ${a.icon}`} />
            <span>{a.label}</span>
          </a>
        ))}
      </nav>
    </>
  );
}

/** Tab-Leiste unten (iPhone). */
function TabBar({ area }: { area: Area }) {
  return (
    <nav className="tabbar">
      {AREAS.map((a) => (
        <a key={a.key} href={areaHash(a.key)} className={`tab ${area === a.key ? "active" : ""}`}>
          <i className={`bi ${a.icon}`} />
          <span>{a.label}</span>
        </a>
      ))}
    </nav>
  );
}

/** Platzhalter, bis To-Do in die gemeinsame App umgezogen ist. */
function TodoMoving() {
  return (
    <div className="app">
      <aside className="sidebar">
        <AreaNav area="todo" />
      </aside>
      <main className="main">
        <div className="content">
          <div className="moving">
            <i className="bi bi-check2-square" />
            <h1>To-Do zieht gerade um</h1>
            <p className="muted">Bis dahin läuft deine To-do-Liste wie gewohnt in der bisherigen App.</p>
            <a className="btn primary" href={LEGACY_TODO_URL}>
              To-Do öffnen <i className="bi bi-box-arrow-up-right" />
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}

export function Shell({ api }: { api: Api }) {
  const [area, setArea] = useState<Area>(() => parseArea(window.location.hash));
  useEffect(() => {
    const onHash = () => setArea(parseArea(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="shell">
      {area === "todo" ? <TodoMoving /> : <Finanzen api={api} nav={<AreaNav area="finanzen" />} />}
      <TabBar area={area} />
    </div>
  );
}
