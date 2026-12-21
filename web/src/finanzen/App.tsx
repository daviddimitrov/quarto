import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { userName } from "../auth";
import type { Api } from "./api";
import { monthToClose, setShortAmounts } from "./format";
import { isLocked, lockSupported, markSeen, unlock } from "./lock";
import { Abschluss } from "./steps/Abschluss";
import { CheckUpTab } from "./steps/CheckUpTab";
import { ContractsTab } from "./steps/ContractsTab";
import { DebtsTab } from "./steps/DebtsTab";
import { HistoryTab } from "./steps/HistoryTab";
import { OverviewTab } from "./steps/OverviewTab";
import { SettingsTab } from "./steps/SettingsTab";
import { StatsTab } from "./steps/StatsTab";
import { YearTab } from "./steps/YearTab";

const VIEWS = [
  { key: "start", label: "Start", icon: "bi-house" },
  { key: "abschluss", label: "Abschluss", icon: "bi-check2-square" },
  { key: "checkup", label: "Check Up", icon: "bi-speedometer2" },
  { key: "vertraege", label: "Verträge", icon: "bi-file-earmark-text" },
  { key: "statistik", label: "Statistik", icon: "bi-bar-chart" },
  { key: "jahr", label: "Jahresrückblick", icon: "bi-stars" },
  { key: "historie", label: "Historie", icon: "bi-graph-up" },
  { key: "aussenstaende", label: "Außenstände", icon: "bi-people" },
] as const;


type View = (typeof VIEWS)[number]["key"] | "einstellungen";

const SHORT_KEY = "quarto.finanzen.kurz";

/** Kurze Beträge sind Standard, ein Tipp auf einen Betrag schaltet um. Gilt pro Gerät. */
function useShortAmounts(): [boolean, (e: MouseEvent) => void] {
  const [on, setOn] = useState(() => localStorage.getItem(SHORT_KEY) !== "0");
  const toggle = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    // Nur reiner Betragstext, keine Knöpfe, Links oder Eingaben
    if (el.closest("button, a, input, select, textarea, label") || el.children.length > 0) return;
    const text = el.textContent ?? "";
    if (!text.includes("€") || text.length > 24) return;
    localStorage.setItem(SHORT_KEY, on ? "0" : "1");
    setOn(!on);
  };
  return [on, toggle];
}

export function App({ api, nav }: { api: Api; nav?: ReactNode }) {
  const [view, setView] = useState<View>("start");
  const [month, setMonth] = useState(() => monthToClose(new Date()));
  const [progress, setProgress] = useState<[number, number] | null>(null);
  // Zähler nur zeigen, solange der Abschluss offen ist, und nur am Menüpunkt Abschluss.
  const openSteps = progress && progress[0] < progress[1] ? progress : null;
  const [menuOpen, setMenuOpen] = useState(false);
  const go = (next: View) => {
    setView(next);
    setMenuOpen(false);
  };
  const locked = useLock();
  const [short, toggleShort] = useShortAmounts();
  // Im Abschluss und in den Einstellungen wird mit genauen Beträgen gearbeitet (Überweisungen, Eingaben)
  setShortAmounts(short && view !== "abschluss" && view !== "einstellungen");
  const current = view === "einstellungen" ? { label: "Einstellungen", icon: "bi-gear" } : VIEWS.find((v) => v.key === view);

  return (
    <div className="app">
      <aside className="sidebar">
        {nav}
        {!locked.on && <>
        <div className="side-section">Finanzen</div>
        <nav className="side-nav">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" className={`side-link ${view === v.key ? "active" : ""}`} onClick={() => setView(v.key)}>
              <i className={`bi ${v.icon}`} />
              <span>{v.label}</span>
              {v.key === "abschluss" && openSteps && (
                <span className="count mono">
                  {openSteps[0]}/{openSteps[1]}
                </span>
              )}
            </button>
          ))}
        </nav>
        <button
          type="button"
          className={`side-link side-account ${view === "einstellungen" ? "active" : ""}`}
          onClick={() => setView("einstellungen")}
        >
          <i className="bi bi-gear" />
          <span>Einstellungen</span>
        </button>
        </>}
      </aside>

      <main className="main">
        {!locked.on && <header className="topbar">
          <button
            type="button"
            className={`icon-btn ${menuOpen ? "active" : ""}`}
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Menü"
            aria-expanded={menuOpen}
          >
            <i className={`bi ${menuOpen ? "bi-x-lg" : "bi-list"}`} />
          </button>
          <div className="topbar-title"><img className="topbar-mark" src="/logo-64.png" alt="" /><span className="logo-text">QUARTO</span></div>
          {current && <div className="page-pill">
            <i className={`bi ${current.icon}`} />
            {current.label}
          </div>}
        </header>}
        {menuOpen && !locked.on && (
          <>
            <button type="button" className="menu-backdrop" aria-label="Menü schließen" onClick={() => setMenuOpen(false)} />
            <nav className="menu">
              {VIEWS.map((v) => (
                <button key={v.key} type="button" className={`side-link ${view === v.key ? "active" : ""}`} onClick={() => go(v.key)}>
                  <i className={`bi ${v.icon}`} />
                  <span>{v.label}</span>
                  {v.key === "abschluss" && openSteps && (
                    <span className="count mono">
                      {openSteps[0]}/{openSteps[1]}
                    </span>
                  )}
                </button>
              ))}
              <button type="button" className={`side-link ${view === "einstellungen" ? "active" : ""}`} onClick={() => go("einstellungen")}>
                <i className="bi bi-gear" />
                <span>Einstellungen</span>
              </button>
            </nav>
          </>
        )}

        <div className="content" onClick={toggleShort}>
          {locked.on && <LockScreen onUnlock={locked.release} />}
          {!locked.on && view === "start" && <OverviewTab api={api} onGo={go} />}
          {!locked.on && view === "abschluss" && <Abschluss key={month} api={api} month={month} onMonth={setMonth} onProgress={setProgress} />}
          {!locked.on && view === "checkup" && <CheckUpTab api={api} />}
          {!locked.on && view === "vertraege" && <ContractsTab api={api} />}
          {!locked.on && view === "statistik" && <StatsTab api={api} />}
          {!locked.on && view === "jahr" && <YearTab api={api} />}
          {!locked.on && view === "historie" && <HistoryTab api={api} />}
          {!locked.on && view === "aussenstaende" && <DebtsTab api={api} />}
          {!locked.on && view === "einstellungen" && <SettingsTab api={api} />}
        </div>
      </main>
    </div>
  );
}

/** Sperre beim Öffnen und nach jeder Pause über fünf Minuten (lock.ts). Solange Finanzen offen und
 *  zu sehen ist, läuft die Zeit nicht ab. */
function useLock() {
  const [on, setOn] = useState(() => isLocked());
  useEffect(() => {
    // Gerät ohne Face ID/Touch ID: keine Sperre
    void lockSupported().then((ok) => !ok && setOn(false));
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (isLocked()) setOn(true);
      else markSeen();
    };
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      if (!isLocked()) markSeen();
    };
  }, []);
  return { on, release: () => setOn(false) };
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await unlock(userName() ?? "Quarto");
      onUnlock();
    } catch {
      setError("Nicht entsperrt. Noch einmal versuchen?");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lock-screen">
      <div className="lock-ring">
        <svg className="faceid" viewBox="0 0 64 64" fill="none" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <defs>
            <linearGradient id="faceid-gr" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#FF8CCB" />
              <stop offset=".5" stopColor="#EC4FA8" />
              <stop offset="1" stopColor="#B37BFF" />
            </linearGradient>
          </defs>
          <g stroke="url(#faceid-gr)">
            <path d="M4 18V10a6 6 0 0 1 6-6h8M46 4h8a6 6 0 0 1 6 6v8M60 46v8a6 6 0 0 1-6 6h-8M18 60h-8a6 6 0 0 1-6-6v-8" />
            <path d="M22 24v5M42 24v5M32 24v12h-3M23 43c5 5 13 5 18 0" />
          </g>
        </svg>
      </div>
      <div className="lock-title">Finanzen gesperrt</div>
      <div className="muted">Zum Ansehen mit Face ID bestätigen.</div>
      <button type="button" className="btn primary" disabled={busy} onClick={() => void go()}>
        <i className="bi bi-person-bounding-box" /> Entsperren
      </button>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
