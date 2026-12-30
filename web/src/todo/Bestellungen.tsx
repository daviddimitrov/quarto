/** Frage auf Heute zu einer Bestellung aus Gmail (bestellungen.py). „Etwas zurück“ legt das To-do mit Frist an. */

import { useState } from "react";

import { errorText, type TodoApi } from "./api";
import { parseIso } from "./dates";
import type { TodoStore } from "./store";
import type { Bestellung } from "./types";
import "./bestellungen.css";

const euro = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const tag = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long" });

export function bestellText(b: Bestellung): string {
  const frist = `Rückgabe bis ${b.geschaetzt ? "ca. " : ""}${tag.format(parseIso(b.bis))}`;
  return b.betrag === null ? frist : `${euro.format(b.betrag)} · ${frist}`;
}

export function BestellFrage({ bestellung, api, store }: { bestellung: Bestellung; api: TodoApi; store: TodoStore }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const antworten = async (antwort: "behalten" | "zurueck") => {
    setBusy(true);
    setError(null);
    try {
      store.setBestellungen(await api.bestellungAntwort(bestellung.id, antwort));
      // Das neue To-do steht bis morgen unter Planen
      void store.load();
    } catch (e) {
      setError(errorText(e, "Nicht gespeichert"));
      setBusy(false);
    }
  };
  return (
    <div className="best-karte">
      <strong>{bestellung.shop}: behalten oder zurück?</strong>
      <small>{bestellText(bestellung)}</small>
      {error && <small role="alert">{error}</small>}
      <div>
        <button type="button" className="btn" disabled={busy} onClick={() => void antworten("behalten")}>
          <i className="bi bi-check-lg" /> Behalten
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void antworten("zurueck")}>
          <i className="bi bi-arrow-return-left" /> Etwas zurück
        </button>
      </div>
    </div>
  );
}
