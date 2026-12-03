import { useEffect, useState } from "react";

import { AREAS, areaHash, parseArea, type Area } from "./area";
import type { EinkaufApi } from "./einkauf/api";
import { Einkauf } from "./einkauf/Einkauf";
import type { Api } from "./finanzen/api";
import { App as Finanzen } from "./finanzen/App";
import type { TodoApi } from "./todo/api";
import type { TodoStore } from "./todo/store";
import { Todo } from "./todo/Todo";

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

export function Shell({ api, todo, todoApi, einkauf }: { api: Api; todo: TodoStore; todoApi: TodoApi; einkauf: EinkaufApi }) {
  const [area, setArea] = useState<Area>(() => parseArea(window.location.hash));
  useEffect(() => {
    const onHash = () => setArea(parseArea(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="shell">
      {area === "todo" && <Todo store={todo} api={todoApi} nav={<AreaNav area="todo" />} />}
      {area === "einkauf" && <Einkauf api={einkauf} nav={<AreaNav area="einkauf" />} />}
      {area === "finanzen" && <Finanzen api={api} nav={<AreaNav area="finanzen" />} />}
      <TabBar area={area} />
    </div>
  );
}
