import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import { areaHash, availableAreas, parseArea, type Area } from "./area";
import type { EinkaufApi } from "./einkauf/api";
import { Einkauf } from "./einkauf/Einkauf";
import type { Api } from "./finanzen/api";
import { App as Finanzen } from "./finanzen/App";
import type { TodoApi } from "./todo/api";
import type { TodoStore } from "./todo/store";
import { Todo } from "./todo/Todo";
import { withTransition } from "./motion";

/** Bereiche in der Seitenleiste (Mac). */
export function AreaNav({ area }: { area: Area }) {
  return (
    <>
      <div className="brand">
        <img src="/logo-64.png" alt="" width="18" height="18" />
        Quarto
      </div>
      <nav className="area-nav">
        {availableAreas().map((a) => (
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
      {availableAreas().map((a) => (
        <a key={a.key} href={areaHash(a.key)} className={`tab ${area === a.key ? "active" : ""}`}>
          <i className={`bi ${a.icon}`} />
          <span>{a.label}</span>
        </a>
      ))}
    </nav>
  );
}

export function Shell({ api, todo, todoApi, einkauf }: { api: Api; todo: TodoStore; todoApi: TodoApi; einkauf: EinkaufApi }) {
  const [area, setArea] = useState<Area>(() => parseArea(window.location.hash));
  useEffect(() => {
    // Beim Bereichswechsel blendet die Seite weich über, die Tab-Leiste bleibt stehen (siehe motion.ts)
    const onHash = () => {
      const next = parseArea(window.location.hash);
      withTransition(() => flushSync(() => setArea(next)));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Akzentfarbe des Bereichs, siehe styles.css. Am <html>, damit auch Dialoge und Menüs sie bekommen
  useEffect(() => {
    document.documentElement.dataset.area = area;
  }, [area]);

  return (
    <div className="shell">
      {(area === "todo" || area === "freizeit") && <Todo store={todo} api={todoApi} area={area} nav={<AreaNav area={area} />} />}
      {area === "einkauf" && <Einkauf api={einkauf} nav={<AreaNav area="einkauf" />} />}
      {area === "finanzen" && <Finanzen api={api} nav={<AreaNav area="finanzen" />} />}
      <TabBar area={area} />
      <div className="statusbar-fill" aria-hidden="true" />
    </div>
  );
}
