import { useEffect, useRef, useState } from "react";

import { logout } from "../auth";
import type { Api, PinResult, PinStatus } from "./api";

const OFFLINE = "Keine Verbindung. Noch einmal versuchen?";
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"];

export const wrongPin = ({ left }: PinResult) => `Falsche PIN, noch ${left} ${left === 1 ? "Versuch" : "Versuche"}`;

/** Ring mit vier Vierteln und Zifferntasten. Ruft onPin nach der vierten Ziffer auf und leert sich danach. */
export function PinPad({ title, hint, error, onPin }: { title: string; hint?: string; error?: string | null; onPin: (pin: string) => Promise<void> | void }) {
  const [pin, setPin] = useState("");
  const send = useRef(onPin);
  send.current = onPin;

  const press = (key: string) => setPin((p) => (key === "back" ? (p.length < 4 ? p.slice(0, -1) : p) : p.length < 4 ? p + key : p));

  useEffect(() => {
    if (pin.length < 4) return;
    let gone = false;
    void Promise.resolve(send.current(pin)).finally(() => !gone && setPin(""));
    return () => {
      gone = true;
    };
  }, [pin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const wrong = Boolean(error) && pin === "";
  return (
    <>
      <div className={`pin-ring ${wrong ? "wrong" : ""}`} role="img" aria-label={`${pin.length} von 4 Ziffern`}>
        <svg viewBox="0 0 150 150" fill="none" strokeWidth="7" strokeLinecap="round" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <path key={i} className={i < pin.length ? "on" : ""} d="M85.3 9.8A66 66 0 0 1 140.2 64.7" transform={`rotate(${i * 90} 75 75)`} />
          ))}
        </svg>
        <i className="bi bi-lock-fill" />
      </div>
      <div className="lock-title">{title}</div>
      <div className={`pin-hint ${wrong ? "wrong" : ""}`} role="status">
        {wrong ? error : hint}
      </div>
      <div className="pin-keys">
        {KEYS.map((k) =>
          k === "" ? (
            <span key="leer" />
          ) : (
            <button key={k} type="button" className={k === "back" ? "back" : ""} aria-label={k === "back" ? "Löschen" : undefined} onClick={() => press(k)}>
              {k === "back" ? <i className="bi bi-backspace" /> : k}
            </button>
          ),
        )}
      </div>
    </>
  );
}

/** Neue PIN zweimal eingeben und speichern. `old` braucht es nur, wenn es schon eine gibt. */
export function NewPin({ api, old, onDone }: { api: Api; old?: string; onDone: (result: PinResult) => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enter = async (pin: string) => {
    setError(null);
    if (first === null) return setFirst(pin);
    if (pin !== first) {
      setFirst(null);
      return setError("Die beiden PINs waren verschieden");
    }
    try {
      onDone(await api.savePin(pin, old));
    } catch {
      setError(OFFLINE);
    }
  };
  return first === null ? (
    <PinPad key="neu" title="PIN festlegen" hint="Vier Ziffern, gilt auf allen Geräten" error={error} onPin={enter} />
  ) : (
    <PinPad key="nochmal" title="PIN wiederholen" hint="Zur Sicherheit noch einmal" error={error} onPin={enter} />
  );
}

/** Eine schon vergebene PIN abfragen. Nach zu vielen Fehlversuchen meldet der Server „anmelden“. */
export function EnterPin({ api, title, onOk, onStatus }: { api: Api; title: string; onOk: (pin: string) => void; onStatus: (status: PinStatus) => void }) {
  const [error, setError] = useState<string | null>(null);
  const enter = async (pin: string) => {
    setError(null);
    try {
      const result = await api.checkPin(pin);
      if (result.ok) onOk(pin);
      else if (result.status !== "an") onStatus(result.status);
      else setError(wrongPin(result));
    } catch {
      setError(OFFLINE);
    }
  };
  return <PinPad title={title} error={error} onPin={enter} />;
}

/** Neue PIN gibt es nur nach einer neuen Anmeldung. */
export function SignInAgain({ text, before, onCancel }: { text: string; before?: () => Promise<unknown>; onCancel?: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    try {
      await before?.();
      logout();
    } catch {
      setError(OFFLINE);
    }
  };
  return (
    <>
      <div className="lock-title">Neue PIN</div>
      <div className="muted">{text}</div>
      <button type="button" className="btn primary" onClick={() => void go()}>
        Neu anmelden
      </button>
      {onCancel && (
        <button type="button" className="pin-link" onClick={onCancel}>
          Abbrechen
        </button>
      )}
      {error && <p className="error small">{error}</p>}
    </>
  );
}

export function LockScreen({ api, onUnlock }: { api: Api; onUnlock: () => void }) {
  // Bis der Server antwortet, steht schon das PIN-Feld da: Das ist fast immer richtig.
  const [status, setStatus] = useState<PinStatus>("an");
  const [forgot, setForgot] = useState(false);
  useEffect(() => {
    let gone = false;
    api.pin().then(
      (r) => !gone && (r.status === "aus" ? onUnlock() : setStatus(r.status)),
      () => undefined, // kein Netz: meldet sich bei der Eingabe
    );
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  return (
    <div className="lock-screen">
      {status === "anmelden" ? (
        <SignInAgain text="Die alte PIN gilt nicht mehr. Melde dich neu an, danach legst du eine neue fest." />
      ) : status === "neu" ? (
        <NewPin api={api} onDone={onUnlock} />
      ) : forgot ? (
        <SignInAgain
          text="Die alte PIN gilt dann auf keinem Gerät mehr. Du meldest dich neu an und legst danach eine neue fest."
          before={api.forgotPin}
          onCancel={() => setForgot(false)}
        />
      ) : (
        <>
          <EnterPin api={api} title="PIN eingeben" onOk={onUnlock} onStatus={setStatus} />
          <button type="button" className="pin-link" onClick={() => setForgot(true)}>
            PIN vergessen?
          </button>
        </>
      )}
    </div>
  );
}
