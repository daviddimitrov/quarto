/** Läden in den Einkauf-Einstellungen: anlegen, umbenennen, löschen. */
import { useState } from "react";

import { Neu, Zeile } from "../Einstellungsliste";
import { Formular } from "../todo/dialogs";
import type { EinkaufApi, State, Store } from "./api";
import { SUPERMARKET } from "./logic";
import { newId } from "./offline";

function StoreDialog({ store, stores, onSave, onDelete, onClose }: { store: Store; stores: Store[]; onSave: (store: Store) => Promise<unknown>; onDelete?: () => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(store.name);
  const taken = [SUPERMARKET, ...stores.filter((s) => s.id !== store.id).map((s) => s.name)].some((n) => n.toLowerCase() === name.trim().toLowerCase());
  return (
    <Formular title="Laden" frage={`${store.name} löschen? Die Artikel gehen zurück zum Supermarkt.`} gesperrt={!name.trim() || taken} onClose={onClose} onSave={() => onSave({ id: store.id, name: name.trim() })} onDelete={onDelete}>
      <label className="field">
        <span>Name</span>
        <input value={name} maxLength={80} placeholder="Feinkostladen" autoFocus autoCapitalize="words" onChange={(e) => setName(e.target.value)} />
      </label>
      {taken && (
        <p className="small" role="alert">
          Diesen Laden gibt es schon.
        </p>
      )}
    </Formular>
  );
}

export function StoreSettings({ stores, run, api }: { stores: Store[]; run: (call: () => Promise<State>) => Promise<void>; api: EinkaufApi }) {
  const [open, setOpen] = useState<Store | null>(null);
  // Fehler zeigt der Dialog selbst, erst die fertige Antwort geht an den Stand
  const send = async (call: Promise<State>) => {
    const state = await call;
    setOpen(null);
    void run(async () => state);
  };
  return (
    <div className="es-gruppe">
      <h2>Läden</h2>
      {stores.length > 0 && (
        <div className="es-karte">
          {stores.map((s) => (
            <Zeile key={s.id} icon="bi-shop" titel={s.name} onClick={() => setOpen(s)} />
          ))}
        </div>
      )}
      <Neu text="Laden" onClick={() => setOpen({ id: newId(), name: "" })} />
      <p className="es-hinweis">Alle Artikel gehören zum Supermarkt, bis du beim Artikel einen anderen Laden wählst.</p>
      {open && <StoreDialog store={open} stores={stores} onClose={() => setOpen(null)} onSave={(s) => send(api.saveStore(s))} onDelete={open.name ? () => send(api.deleteStore(open.id)) : undefined} />}
    </div>
  );
}
