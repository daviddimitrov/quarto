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
import { viewportStuck } from "./viewport";

/** Damit die App auch ohne Netz startet (sw.js hält Seite und Bundles vor). Im Dev-Server stört er nur. */
function registerServiceWorker() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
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
  const realign = () =>
    setTimeout(() => {
      const y = window.scrollY;
      window.scrollTo(0, y + 1);
      window.scrollTo(0, y);
    }, 100);
  document.addEventListener("focusout", realign);
  window.visualViewport?.addEventListener("resize", realign);
}

/**
 * iOS-Web-App startet oder kommt zurück mit ca. 59 px kürzerer Ansicht (dunkler Rand unten, Tab-Leiste zu hoch).
 * Kurz display:none auf #root zwingt WebKit, die Höhe neu zu messen.
 * shortcut: Umgehung für einen Apple-Fehler, entfernen sobald iOS ihn behebt.
 */
function healViewport() {
  const heal = () =>
    setTimeout(() => {
      const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      const long = Math.max(screen.width, screen.height);
      const short = Math.min(screen.width, screen.height);
      if (document.activeElement?.matches("input, textarea") || !viewportStuck(standalone, window.innerHeight, long, short, matchMedia("(orientation: portrait)").matches)) return;
      const root = document.getElementById("root");
      if (!root) return;
      const y = window.scrollY;
      root.style.display = "none";
      void root.offsetHeight;
      root.style.display = "";
      window.scrollTo(0, y);
    }, 150);
  heal();
  document.addEventListener("focusout", heal);
  window.addEventListener("pageshow", heal);
  document.addEventListener("visibilitychange", () => !document.hidden && heal());
}

async function start() {
  registerServiceWorker();
  fixViewportAfterKeyboard();
  healViewport();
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
