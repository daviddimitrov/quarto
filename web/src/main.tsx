import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { EinkaufApi } from "./einkauf/api";
import { Api } from "./finanzen/api";
import { accessToken, forgetOldLogin, isLoggedIn, userName, type AppConfig } from "./auth";
import { Login } from "./Login";
import { Shell } from "./Shell";
import { TodoApi } from "./todo/api";
import { TodoStore } from "./todo/store";
import "./styles.css";
import "./neon.css";
import "./regeln.css";

/** Damit die App auch ohne Netz startet (sw.js hält Seite und Bundles vor). Im Dev-Server stört er nur. */
function registerServiceWorker() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

/** Tipp auf eine Mitteilung bei laufender App (sw.js): zur gemeinten Ansicht wechseln, ohne Ziel bleibt alles stehen. */
function followNotifications() {
  navigator.serviceWorker?.addEventListener("message", (e: MessageEvent<{ url?: string }>) => {
    const hash = new URL(e.data?.url ?? "/", window.location.origin).hash;
    if (hash) window.location.hash = hash;
  });
}

/** Ohne Netz lässt sich ein abgelaufenes Token nicht erneuern. Wer angemeldet ist, kommt trotzdem rein. */
async function signedIn(config: AppConfig): Promise<boolean> {
  try {
    return (await accessToken(config)) !== null;
  } catch {
    return isLoggedIn();
  }
}

/**
 * iOS 26 (WebKit-Bug 297779): nach dem Schließen der Tastatur bleibt die feste Tab-Leiste mitten im Bild hängen.
 * Ein Mini-Scroll (1 px hin und zurück) lässt Safari die Ansicht neu ausrichten.
 * shortcut: Umgehung für einen Apple-Fehler, entfernen sobald iOS ihn behebt.
 */
function fixViewportAfterKeyboard() {
  const typing = () => document.activeElement?.matches("input, textarea, select, [contenteditable]");
  const realign = () => {
    if (typing()) return;
    const y = window.scrollY;
    window.scrollTo(0, y + 1);
    window.scrollTo(0, y);
  };
  // Die Tastatur fährt ca. 300 ms lang ein/aus; ein einzelner Scroll nach 100 ms kommt zu früh und greift nicht.
  const later = () => [100, 400, 800].forEach((ms) => setTimeout(realign, ms));
  document.addEventListener("focusout", later);
  // Der Streifen unten tritt nur auf, wenn die Seite scrollbar ist: genau dann wirkt der Mini-Scroll. Daher auch beim Öffnen/Zurückkehren.
  window.addEventListener("pageshow", later);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && later());
  later();
  window.visualViewport?.addEventListener("resize", later);
  // Bleibt die Ansicht verschoben (offsetTop > 0) obwohl keine Tastatur offen ist, springt die feste Tab-Leiste mit.
  window.visualViewport?.addEventListener("scroll", () => {
    if (!typing() && (window.visualViewport?.offsetTop ?? 0) > 0 && window.scrollY === 0) later();
  });
}

async function start() {
  registerServiceWorker();
  followNotifications();
  fixViewportAfterKeyboard();
  const root = createRoot(document.getElementById("root") as HTMLElement);
  try {
    // Ohne Cache: nach einem Deploy kann sich die Client-ID ändern
    const config = (await (await fetch("/config.json", { cache: "no-store" })).json()) as AppConfig;
    forgetOldLogin();
    if (!(await signedIn(config))) {
      root.render(
        <StrictMode>
          <Login config={config} onDone={() => window.location.reload()} />
        </StrictMode>,
      );
      return;
    }
    const todoApi = new TodoApi(config, userName);
    root.render(
      <StrictMode>
        <Shell api={new Api(config)} todo={new TodoStore(todoApi, `quarto.todo.${userName() ?? ""}`)} todoApi={todoApi} einkauf={new EinkaufApi(config)} />
      </StrictMode>,
    );
  } catch (err) {
    root.render(<p className="error" style={{ padding: 24 }}>Start fehlgeschlagen: {String(err)}</p>);
  }
}

void start();
