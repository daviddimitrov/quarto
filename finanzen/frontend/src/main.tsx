import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { Api } from "./api";
import { App } from "./App";
import { accessToken, handleRedirect, login, type AppConfig } from "./auth";
import "./styles.css";

async function start() {
  const root = createRoot(document.getElementById("root") as HTMLElement);
  try {
    const config = (await (await fetch("/config.json")).json()) as AppConfig;
    await handleRedirect(config);
    if (!(await accessToken(config))) {
      await login(config);
      return;
    }
    root.render(
      <StrictMode>
        <App api={new Api(config)} config={config} />
      </StrictMode>,
    );
  } catch (err) {
    root.render(<p className="error" style={{ padding: 24 }}>Start fehlgeschlagen: {String(err)}</p>);
  }
}

void start();
