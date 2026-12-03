import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AssistentApi } from "./assistent/api";
import { EinkaufApi } from "./einkauf/api";
import { Api } from "./finanzen/api";
import { accessToken, forgetOldLogin, isLoggedIn, userName, type AppConfig } from "./auth";
import { Login } from "./Login";
import { Shell } from "./Shell";
import { TodoApi } from "./todo/api";
import { TodoStore } from "./todo/store";
import "./styles.css";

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

async function start() {
  registerServiceWorker();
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
        <Shell api={new Api(config)} todo={new TodoStore(todoApi, `quarto.todo.${userName() ?? ""}`)} todoApi={todoApi} einkauf={new EinkaufApi(config)} assistentApi={new AssistentApi(config)} />
      </StrictMode>,
    );
  } catch (err) {
    root.render(<p className="error" style={{ padding: 24 }}>Start fehlgeschlagen: {String(err)}</p>);
  }
}

void start();
