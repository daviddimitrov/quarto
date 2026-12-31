import { useEffect, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";

import { areaHash, availableAreas, parseArea, type Area } from "./area";
import type { EinkaufApi } from "./einkauf/api";
import { Einkauf } from "./einkauf/Einkauf";
import type { Api } from "./finanzen/api";
import { App as Finanzen } from "./finanzen/App";
import type { TodoApi } from "./todo/api";
import { nachtRest } from "./todo/logic";
import { Nacht } from "./todo/Nacht";
import type { TodoStore } from "./todo/store";
import { Todo } from "./todo/Todo";
import { withTransition } from "./motion";

/** Bereiche in der Seitenleiste (Mac). */
export function AreaNav({ area, onHome }: { area: Area; onHome: (e: MouseEvent) => void }) {
  return (
    <>
      <a className="brand" href={areaHash(area)} onClick={onHome} aria-label="Zur Startseite des Bereichs">
        <img src="/logo-64.png" alt="" width="18" height="18" />
        <span>Quarto</span>
      </a>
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

  const [rest, setRest] = useState(() => nachtRest());
  useEffect(() => {
    const check = () => setRest(nachtRest());
    const timer = setInterval(check, 15_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // Akzentfarbe des Bereichs, siehe styles.css. Am <html>, damit auch Dialoge und Menüs sie bekommen
  useEffect(() => {
    document.documentElement.dataset.area = area;
  }, [area]);

  // Logo/Titel: zurück auf die Startseite des Bereichs (wie Purl), neuer key schließt auch Menü, Dialoge und Aufgeklapptes
  const [home, setHome] = useState(0);
  const goHome = (e: MouseEvent) => {
    e.preventDefault();
    window.location.hash = areaHash(area); // vor dem Neuaufbau, sonst liest der Bereich noch die alte Ansicht
    setHome((n) => n + 1);
    window.scrollTo(0, 0);
  };
  const nav = <AreaNav area={area} onHome={goHome} />;
  const brand = (
    <>
      <a className="topbar-title" href={areaHash(area)} onClick={goHome}>
        <img className="topbar-mark" src="/logo-64.png" alt="Zur Startseite des Bereichs" />
        {/* PageHead füllt beide Plätze; ohne Seite (Sperre, Laden) steht hier „Quarto“ */}
        <span className="logo-text" id="kopf-titel" />
      </a>
      <div className="topbar-extra" id="kopf-rechts" />
    </>
  );

  return (
    <>
    {rest > 0 && <Nacht rest={rest} />}
    {/* Nur ausgeblendet, damit um 2 Uhr nichts Angefangenes verloren geht */}
    <div className="shell" hidden={rest > 0}>
      {(area === "todo" || area === "freizeit" || area === "kinder") && <Todo key={home} store={todo} api={todoApi} area={area} nav={nav} brand={brand} />}
      {area === "einkauf" && <Einkauf key={home} api={einkauf} todoApi={todoApi} nav={nav} brand={brand} />}
      {area === "finanzen" && <Finanzen key={home} api={api} nav={nav} brand={brand} />}
      <TabBar area={area} />
      <div className="statusbar-fill" aria-hidden="true" />
    </div>
    </>
  );
}
