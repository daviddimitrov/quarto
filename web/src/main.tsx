import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { Api } from "./finanzen/api";
import { accessToken, forgetOldLogin, type AppConfig } from "./auth";
import { Login } from "./Login";
import { Shell } from "./Shell";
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
    root.render(
      <StrictMode>
        <Shell api={new Api(config)} />
      </StrictMode>,
    );
  } catch (err) {
    root.render(<p className="error" style={{ padding: 24 }}>Start fehlgeschlagen: {String(err)}</p>);
  }
}

void start();
