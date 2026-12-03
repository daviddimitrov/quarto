import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { EinkaufApi } from "./einkauf/api";
import { Api } from "./finanzen/api";
import { accessToken, forgetOldLogin, userName, type AppConfig } from "./auth";
import { Login } from "./Login";
import { Shell } from "./Shell";
import { TodoApi } from "./todo/api";
import { TodoStore } from "./todo/store";
import "./styles.css";

async function start() {
  const root = createRoot(document.getElementById("root") as HTMLElement);
  try {
    // Ohne Cache: nach einem Deploy kann sich die Client-ID ändern
    const config = (await (await fetch("/config.json", { cache: "no-store" })).json()) as AppConfig;
    forgetOldLogin();
    if (!(await accessToken(config))) {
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
