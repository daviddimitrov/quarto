/** Bausteine der Einstellungsseiten: Liste mit Gruppen, Zeilen und Unterseiten. Gleich in allen Bereichen. */
import { useEffect, useRef, useState, type ReactNode } from "react";

import { schritt, SofortSpeicher, unterseite } from "./einstellungen";
import { PageHead } from "./ui";
import "./einstellungen.css";

/** Offene Unterseite, leer für die Liste. Steht im Hash, damit Zurückwischen funktioniert. */
export function useUnterseite(): string {
  const [seite, setSeite] = useState(() => unterseite(window.location.hash));
  useEffect(() => {
    const onHash = () => setSeite(unterseite(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [seite]);
  return seite;
}

/** Rahmen einer Seite. Mit `zurueck` ist es eine Unterseite. */
export function Seite({ titel = "Einstellungen", zurueck, fehler, children }: { titel?: string; zurueck?: string; fehler?: string | null; children: ReactNode }) {
  return (
    <section className="es">
      {zurueck && (
        <a className="es-zurueck" href={zurueck}>
          <i className="bi bi-chevron-left" /> Einstellungen
        </a>
      )}
      <PageHead title={titel} />
      {fehler && (
        <p className="es-fehler" role="alert">
          {fehler}
        </p>
      )}
      {children}
    </section>
  );
}

export function Gruppe({ titel, hinweis, children }: { titel?: string; hinweis?: ReactNode; children: ReactNode }) {
  return (
    <div className="es-gruppe">
      {titel && <h2>{titel}</h2>}
      <div className="es-karte">{children}</div>
      {hinweis && <p className="es-hinweis">{hinweis}</p>}
    </div>
  );
}

function Text({ titel, text }: { titel: string; text?: ReactNode }) {
  return (
    <span className="es-text">
      <b>{titel}</b>
      {text && <small>{text}</small>}
    </span>
  );
}

const Icon = ({ icon }: { icon?: string }) => (icon ? <i className={`bi ${icon} es-icon`} aria-hidden="true" /> : null);

/** Zeile zum Antippen: mit `href` auf eine Unterseite, sonst mit `onClick`. */
export function Zeile({ icon, titel, text, rechts, href, onClick }: { icon?: string; titel: string; text?: ReactNode; rechts?: string; href?: string; onClick?: () => void }) {
  const inhalt = (
    <>
      <Icon icon={icon} />
      <Text titel={titel} text={text} />
      {rechts && <span className="es-rechts">{rechts}</span>}
      <i className="bi bi-chevron-right" aria-hidden="true" />
    </>
  );
  return href ? (
    <a className="es-zeile" href={href}>
      {inhalt}
    </a>
  ) : (
    <button type="button" className="es-zeile" onClick={onClick}>
      {inhalt}
    </button>
  );
}

/** Zeile mit eigenem Bedienelement rechts, etwa Knopf oder Auswahl. */
export function Feldzeile({ icon, titel, text, children }: { icon?: string; titel: string; text?: ReactNode; children?: ReactNode }) {
  return (
    <div className="es-zeile">
      <Icon icon={icon} />
      <Text titel={titel} text={text} />
      {children}
    </div>
  );
}

export function Schalter({ icon, titel, text, an, disabled, onChange }: { icon?: string; titel: string; text?: ReactNode; an: boolean; disabled?: boolean; onChange: (an: boolean) => void }) {
  return (
    <label className="es-zeile">
      <Icon icon={icon} />
      <Text titel={titel} text={text} />
      <input type="checkbox" role="switch" className="switch" disabled={disabled} checked={an} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Zahl mit Minus und Plus. Eintippen geht auch und gilt beim Verlassen des Felds. */
export function Schritte({ titel, text, wert, min, max, weite = 5, einheit, onChange }: { titel: string; text?: string; wert: number; min: number; max: number; weite?: number; einheit?: string; onChange: (wert: number) => void }) {
  const [eingabe, setEingabe] = useState<string | null>(null);
  const uebernehmen = () => {
    const zahl = Number.parseInt(eingabe ?? "", 10);
    setEingabe(null);
    if (!Number.isNaN(zahl) && zahl !== wert) onChange(Math.min(max, Math.max(min, zahl)));
  };
  const knopf = (richtung: 1 | -1) => (
    <button type="button" aria-label={`${titel} ${richtung > 0 ? "erhöhen" : "senken"}`} disabled={richtung > 0 ? wert >= max : wert <= min} onClick={() => onChange(schritt(wert, richtung, min, max, weite))}>
      <i className={`bi ${richtung > 0 ? "bi-plus-lg" : "bi-dash-lg"}`} />
    </button>
  );
  return (
    <Feldzeile titel={titel} text={text}>
      <div className="es-schritt">
        {knopf(-1)}
        <span>
          <input type="number" inputMode="numeric" aria-label={titel} min={min} max={max} value={eingabe ?? wert} onChange={(e) => setEingabe(e.target.value)} onBlur={uebernehmen} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
          {einheit}
        </span>
        {knopf(1)}
      </div>
    </Feldzeile>
  );
}

export function Neu({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button type="button" className="quick" onClick={onClick}>
      <i className="bi bi-plus-lg" />
      <span>{text}</span>
    </button>
  );
}

/** Werte laden und jede Änderung sofort speichern. `aendern` wirft bei einem Fehler, zeigt vorher aber schon den alten Stand. */
export function useSofort<T extends object>(laden: () => Promise<T>, sichern: (wert: T) => Promise<unknown>) {
  const [wert, setWert] = useState<T | null>(null);
  const [ladefehler, setLadefehler] = useState(false);
  const speicher = useRef<SofortSpeicher<T> | null>(null);
  useEffect(() => {
    laden().then(
      (start) => {
        speicher.current = new SofortSpeicher(start, sichern, setWert);
        setWert(start);
      },
      () => setLadefehler(true),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const aendern = (patch: Partial<T>): Promise<void> => speicher.current?.aendern(patch) ?? Promise.resolve();
  return { wert, ladefehler, aendern };
}
