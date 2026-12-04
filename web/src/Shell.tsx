import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import { AREAS, areaHash, parseArea, type Area } from "./area";
import type { AssistentApi } from "./assistent/api";
import { AssistentButton } from "./assistent/Assistent";
import type { EinkaufApi } from "./einkauf/api";
import { Einkauf } from "./einkauf/Einkauf";
import type { Api } from "./finanzen/api";
import { App as Finanzen } from "./finanzen/App";
import type { TodoApi } from "./todo/api";
import type { TodoStore } from "./todo/store";
import { Todo } from "./todo/Todo";
import { withTransition } from "./motion";

/** Was der Assistent-Eintrag braucht. Ohne (z. B. in Tests) fehlt nur der Eintrag. */
export interface AssistentDeps {
  api: AssistentApi;
  todo: TodoStore;
  einkauf: EinkaufApi;
}

/** Bereiche in der Seitenleiste (Mac). */
export function AreaNav({ area, assistent }: { area: Area; assistent?: AssistentDeps }) {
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
        {assistent && <AssistentButton className="side-link" {...assistent} />}
      </nav>
    </>
  );
}

/** Tab-Leiste unten (iPhone). */
function TabBar({ area, assistent }: { area: Area; assistent: AssistentDeps }) {
  return (
    <nav className="tabbar">
      {AREAS.map((a) => (
        <a key={a.key} href={areaHash(a.key)} className={`tab ${area === a.key ? "active" : ""}`}>
          <i className={`bi ${a.icon}`} />
          <span>{a.label}</span>
        </a>
      ))}
      <AssistentButton className="tab" {...assistent} />
    </nav>
  );
}

export function Shell({
  api,
  todo,
  todoApi,
  einkauf,
  assistentApi,
}: {
  api: Api;
  todo: TodoStore;
  todoApi: TodoApi;
  einkauf: EinkaufApi;
  assistentApi: AssistentApi;
}) {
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

  const assistent: AssistentDeps = { api: assistentApi, todo, einkauf };
  return (
    <div className="shell">
      {area === "todo" && <Todo store={todo} api={todoApi} nav={<AreaNav area="todo" assistent={assistent} />} />}
      {area === "einkauf" && <Einkauf api={einkauf} nav={<AreaNav area="einkauf" assistent={assistent} />} />}
      {area === "finanzen" && <Finanzen api={api} nav={<AreaNav area="finanzen" assistent={assistent} />} />}
      <TabBar area={area} assistent={assistent} />
    </div>
  );
}
