import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { viewHash } from "./alle";
import { errorText, type TodoApi } from "./api";
import { Dialog } from "./dialogs";
import { aenderungen, allergieWarnung, alter, anzeige, FELDER, GRUPPEN, kartenLink, ROLLEN, standText, telLink, tierzeichen, veraltet, type Feld, type Gruppe, type Tier } from "./kinder";
import type { TodoStore } from "./store";
import type { Kind, KindKontakt, KindPatch, KinderData } from "./types";
import { EmptyState } from "../ui";
import "./kinder.css";

const CACHE = "kinder";

type Offen =
  | { art: "gruppe"; kind: Kind; gruppe: Gruppe }
  | { art: "feld"; kind: Kind; id: string | null }
  | { art: "kontakt"; kind: Kind; kontakt: KindKontakt | null }
  | null;

/** Stand vom Server, bis dahin der letzte aus dem Cache. */
function useKinder(api: TodoApi, store: TodoStore) {
  const [data, setData] = useState<KinderData | null>(() => store.cached<KinderData>(CACHE));
  const [message, setMessage] = useState("");

  const load = () =>
    api
      .kinder()
      .then((next) => {
        setMessage("");
        setData(next);
        store.remember(CACHE, next);
      })
      .catch(() => setMessage("Keine Verbindung. Du siehst den letzten Stand."));

  useEffect(() => {
    void load();
    // Der andere ändert mit: beim Zurückkommen neu laden
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  return { data, message, load };
}

/** Kinder: Steckbrief je Kind mit Größen, Gesundheit, Kontakten und Nummern. Gilt für den ganzen Haushalt. */
export function Kinder({ api, store }: { api: TodoApi; store: TodoStore }) {
  const { data, message, load } = useKinder(api, store);
  const [id, setId] = useState("");
  const [offen, setOffen] = useState<Offen>(null);

  if (!data) return <div className="empty">{message || "Wird geladen …"}</div>;

  const close = () => setOffen(null);
  /** Der Dialog bleibt bei einem Fehler offen, damit nichts Getipptes verloren geht. */
  const fertig = (arbeit: Promise<unknown>) => arbeit.then(load).then(close);
  const kind = data.kinder.find((k) => k.id === id) ?? data.kinder[0];

  const dialog = offen && (
    <>
      {offen.art === "gruppe" && <GruppeDialog kind={offen.kind} gruppe={offen.gruppe} heute={data.heute} onClose={close} onSave={(patch) => fertig(api.updateKind(offen.kind.id, patch))} />}
      {offen.art === "feld" && <FeldDialog kind={offen.kind} id={offen.id} onClose={close} onSave={(patch) => fertig(api.updateKind(offen.kind.id, patch))} />}
      {offen.art === "kontakt" && (
        <KontaktDialog
          kontakt={offen.kontakt}
          kind={offen.kind}
          kinder={data.kinder}
          onClose={close}
          onSave={(fields) => fertig(api.saveKontakt(offen.kontakt?.id ?? null, fields))}
          onDelete={(k) => fertig(api.deleteKontakt(k.id))}
        />
      )}
    </>
  );

  if (!kind)
    return (
      <section className="kinder">
        <EmptyState icon="bi-balloon-heart" title="Noch kein Kind angelegt" text="Größen, Allergien und Kontakte an einem Ort, für euch beide.">
          <a className="btn primary" href={viewHash("einstellungen")}>
            Kind anlegen
          </a>
        </EmptyState>
      </section>
    );

  const warnung = allergieWarnung(kind);
  const [titel, ...rest] = warnung.split("\n");
  const kontakte = data.kontakte.filter((k) => k.kinder.includes(kind.id));
  const gefuellt = (gruppe: Gruppe) => FELDER[gruppe].filter((f) => kind.werte[f.key] && !(f.key === "allergien" && warnung));
  const eigene = Object.entries(kind.felder).sort(([, a], [, b]) => a.titel.localeCompare(b.titel, "de"));
  const kopf = (gruppe: Gruppe) => <Kopf titel={GRUPPEN[gruppe]} knopf={`${GRUPPEN[gruppe]} bearbeiten`} onClick={() => setOffen({ art: "gruppe", kind, gruppe })} />;
  const leer = (gruppe: Gruppe) => <Hinzu text={`${GRUPPEN[gruppe]} eintragen`} onClick={() => setOffen({ art: "gruppe", kind, gruppe })} />;

  return (
    <section className="kinder">
      {message && <p className="small muted gift-msg">{message}</p>}
      {data.kinder.length > 1 && (
        <div className="seg seg-small" role="tablist" aria-label="Kind">
          {data.kinder.map((k) => (
            <button key={k.id} type="button" role="tab" aria-selected={k.id === kind.id} className={k.id === kind.id ? "active" : ""} onClick={() => setId(k.id)}>
              {k.name}
            </button>
          ))}
        </div>
      )}

      <div className="panel kind-kopf">
        <KindName kind={kind} heute={data.heute} />
      </div>

      {warnung && (
        <button type="button" className="panel kind-warnung" onClick={() => setOffen({ art: "gruppe", kind, gruppe: "gesundheit" })}>
          <i className="bi bi-exclamation-triangle-fill" aria-label="Allergie" />
          <span>
            <b>{titel}</b>
            {rest.length > 0 && <small>{rest.join("\n")}</small>}
          </span>
        </button>
      )}

      {kopf("groessen")}
      {gefuellt("groessen").length === 0 && leer("groessen")}
      <div className="kind-kacheln">
        {gefuellt("groessen").map((f) => {
          const w = kind.werte[f.key];
          return (
            <button key={f.key} type="button" className="panel" onClick={() => setOffen({ art: "gruppe", kind, gruppe: "groessen" })}>
              <span className="kind-label">{f.label}</span>
              <b>{anzeige(f, w.wert)}</b>
              <small className={veraltet(w, data.heute) ? "alt" : ""}>{standText(w, data.heute)}</small>
            </button>
          );
        })}
      </div>

      <Kopf titel="Kontakte" />
      {kontakte.map((k) => (
        <div key={k.id} className="panel kind-kontakt">
          <button type="button" className="kind-kontakt-text" aria-label={`${k.name || k.rolle} bearbeiten`} onClick={() => setOffen({ art: "kontakt", kind, kontakt: k })}>
            {k.name && k.rolle && <span className="kind-label">{k.rolle}</span>}
            <b>{k.name || k.rolle}</b>
            {k.adresse && <small>{k.adresse}</small>}
          </button>
          {k.telefon && (
            <a className="kind-rund voll" href={telLink(k.telefon)} aria-label={`${k.name || k.rolle} anrufen`}>
              <i className="bi bi-telephone-fill" />
            </a>
          )}
          {k.adresse && (
            <a className="kind-rund" href={kartenLink(k.adresse)} target="_blank" rel="noopener noreferrer" aria-label="Auf der Karte zeigen">
              <i className="bi bi-geo-alt" />
            </a>
          )}
          {k.website && (
            <a className="kind-rund" href={k.website} target="_blank" rel="noopener noreferrer" aria-label="Website öffnen">
              <i className="bi bi-globe" />
            </a>
          )}
        </div>
      ))}
      <Hinzu text="Kontakt" onClick={() => setOffen({ art: "kontakt", kind, kontakt: null })} />

      {kopf("gesundheit")}
      {gefuellt("gesundheit").length === 0 && !warnung && leer("gesundheit")}
      {gefuellt("gesundheit").length > 0 && (
        <div className="panel kind-liste">
          {gefuellt("gesundheit").map((f) => (
            <div key={f.key}>
              <span>{f.label}</span>
              <b>{anzeige(f, kind.werte[f.key].wert)}</b>
            </div>
          ))}
        </div>
      )}

      {kopf("nummern")}
      {gefuellt("nummern").length === 0 && leer("nummern")}
      {gefuellt("nummern").length > 0 && (
        <div className="panel kind-liste">
          {gefuellt("nummern").map((f) => (
            <Kopierbar key={f.key} label={f.label} text={anzeige(f, kind.werte[f.key].wert)} />
          ))}
        </div>
      )}

      <Kopf titel="Gut zu wissen" />
      {eigene.length > 0 && (
        <div className="panel kind-liste">
          {eigene.map(([fid, f]) => (
            <button key={fid} type="button" onClick={() => setOffen({ art: "feld", kind, id: fid })}>
              <span>{f.titel}</span>
              <b>{f.text}</b>
            </button>
          ))}
        </div>
      )}
      <Hinzu text="Eigenes Feld" onClick={() => setOffen({ art: "feld", kind, id: null })} />
      {dialog}
    </section>
  );
}

/** Leuchtlinien auf 100 × 100: „linie“ und „flaeche“ sind die linke Hälfte und werden gespiegelt, „mitte“ und „nase“ nicht. */
const TIERE: Record<Tier, { linie: string; mitte?: string; flaeche: string; nase: string }> = {
  tiger: {
    linie: "M50 21C44 21 39 22 35 24.5C32 13 15 14 17 27C17.5 31 19.5 34 22.5 36C17 46 16 58 21 67C26 79 38 86 50 86M41 28.5Q41.5 34 45 38M18.5 50L28 52M19.5 61L29 60.5M50 69Q49 75.5 41 74",
    mitte: "M50 26V37",
    flaeche: "M37 48.3a3.7 3.7 0 1 0 .01 0Z",
    nase: "M44.5 62Q50 60 55.5 62Q54 68 50 69.5Q46 68 44.5 62Z",
  },
  ziege: {
    linie: "M50 32C41 32 32 35 31 45C30 55 35 62 37 70C39 80 44 84 50 84M34 37C28 29 27 19 31 11C38 15 44 23 45 32.3M31 43C22 39 11 44 6 57C16 62 27 59 31.8 53M44.5 83Q46 91 50 95M50 42Q45 40 43.5 34M50 71Q48.5 77 43.5 75",
    flaeche: "M41 50.3a3.7 3.7 0 1 0 .01 0Z",
    nase: "M45 65.5Q50 63.5 55 65.5Q53.5 70.5 50 71.5Q46.5 70.5 45 65.5Z",
  },
};

function KindTier({ tier, erwartet }: { tier: Tier; erwartet: boolean }) {
  const id = useId();
  const { linie, mitte, flaeche, nase } = TIERE[tier];
  const farbe = `url(#${id})`;
  const haelfte = (
    <>
      <path d={linie} />
      <path d={flaeche} fill={farbe} stroke="none" />
    </>
  );
  return (
    <svg className={`kind-tier${erwartet ? " erwartet" : ""}`} viewBox="0 0 100 100" fill="none" stroke={farbe} aria-hidden="true">
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="10" y1="10" x2="90" y2="95">
        <stop stopColor="#FFE9E6" />
        <stop offset=".5" stopColor="#FFA8A2" />
        <stop offset="1" stopColor="#EE6F75" />
      </linearGradient>
      {haelfte}
      <g transform="matrix(-1 0 0 1 100 0)">{haelfte}</g>
      {mitte && <path d={mitte} />}
      <path d={nase} fill={farbe} stroke="none" />
    </svg>
  );
}

function KindName({ kind, heute }: { kind: Kind; heute: string }) {
  const text = alter(kind, heute);
  const tier = tierzeichen(kind.geburtstag);
  return (
    <>
      {tier ? (
        <KindTier tier={tier} erwartet={kind.erwartet} />
      ) : (
        <span className={`kind-bild${kind.erwartet ? " erwartet" : ""}`} aria-hidden="true">
          {kind.name[0].toUpperCase()}
        </span>
      )}
      <span className="kind-name">
        <b>{kind.name}</b>
        {text && <small>{text}</small>}
      </span>
    </>
  );
}

/** Einstellungen von Kinder: Kinder anlegen, umbenennen, Geburtsdatum ändern und löschen. */
export function KinderEinstellungen({ api, store }: { api: TodoApi; store: TodoStore }) {
  const { data, message, load } = useKinder(api, store);
  /** "neu" oder das Kind, dessen Dialog offen ist */
  const [offen, setOffen] = useState<Kind | "neu" | null>(null);
  if (!data) return <div className="empty">{message || "Wird geladen …"}</div>;

  const kind = offen === "neu" ? null : offen;
  const close = () => setOffen(null);
  const fertig = (arbeit: Promise<unknown>) => arbeit.then(load).then(close);
  return (
    <section className="kinder">
      {message && <p className="small muted gift-msg">{message}</p>}
      {data.kinder.map((k) => (
        <button key={k.id} type="button" className="panel kind-kopf" aria-label={`${k.name} bearbeiten`} onClick={() => setOffen(k)}>
          <KindName kind={k} heute={data.heute} />
          <i className="bi bi-pencil" />
        </button>
      ))}
      <Hinzu text="Kind anlegen" onClick={() => setOffen("neu")} />
      {offen && (
        <KindDialog kind={kind} onClose={close} onSave={(fields) => fertig(kind ? api.updateKind(kind.id, fields) : api.addKind(fields))} onDelete={(k) => fertig(api.deleteKind(k.id))} />
      )}
    </section>
  );
}

function Kopf({ titel, knopf, onClick }: { titel: string; knopf?: string; onClick?: () => void }) {
  return (
    <div className="section-head static kind-head">
      <span>{titel}</span>
      <span className="rule" />
      {onClick && (
        <button type="button" aria-label={knopf} onClick={onClick}>
          <i className="bi bi-pencil" />
        </button>
      )}
    </div>
  );
}

function Hinzu({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button type="button" className="quick dashed kind-hinzu" onClick={onClick}>
      <i className="bi bi-plus-lg" />
      {text}
    </button>
  );
}

function Kopierbar({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      })
      .catch(() => undefined);
  };
  return (
    <button type="button" aria-label={`${label} kopieren`} onClick={copy}>
      <span>{label}</span>
      <b>{done ? "Kopiert" : text}</b>
      <i className={`bi ${done ? "bi-check2" : "bi-copy"}`} />
    </button>
  );
}

/** Rahmen aller Formulare hier: speichert, zeigt Fehler im Dialog und sperrt so lange die Knöpfe. */
function Formular({ title, frage, onSave, onDelete, onClose, children }: { title: string; /** Rückfrage vor dem Löschen. */ frage?: string; onSave: () => Promise<unknown>; onDelete?: () => Promise<unknown>; onClose: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = (arbeit: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    arbeit().catch((e: unknown) => {
      setError(errorText(e, "Konnte nicht gespeichert werden. Bitte noch einmal versuchen."));
      setBusy(false);
    });
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          run(onSave);
        }}
      >
        {children}
        {error && (
          <p className="small" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          {onDelete && (
            <button type="button" className="btn danger" disabled={busy} onClick={() => window.confirm(frage) && run(onDelete)}>
              Löschen
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function KindDialog({ kind, onSave, onDelete, onClose }: { kind: Kind | null; onSave: (fields: Pick<Kind, "name" | "geburtstag" | "erwartet">) => Promise<unknown>; onDelete: (kind: Kind) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(kind?.name ?? "");
  const [geburtstag, setGeburtstag] = useState(kind?.geburtstag ?? "");
  const [erwartet, setErwartet] = useState(kind?.erwartet ?? false);
  return (
    <Formular
      title={kind ? kind.name : "Kind anlegen"}
      frage={`${kind?.name} mit allen Angaben löschen? Das lässt sich nicht rückgängig machen.`}
      onClose={onClose}
      onSave={() => onSave({ name, geburtstag, erwartet })}
      onDelete={kind ? () => onDelete(kind) : undefined}
    >
      <label className="field">
        <span>Name</span>
        <input value={name} required maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="kind-gilt kind-erwartet">
        <button type="button" className={erwartet ? "an" : ""} aria-pressed={erwartet} onClick={() => setErwartet(!erwartet)}>
          <i className={`bi ${erwartet ? "bi-check-circle-fill" : "bi-circle"}`} /> Noch nicht geboren
        </button>
      </div>
      <label className="field">
        <span>{erwartet ? "Errechneter Termin" : "Geburtstag"}</span>
        <input type="date" value={geburtstag} onChange={(e) => setGeburtstag(e.target.value)} />
      </label>
    </Formular>
  );
}

function GruppeDialog({ kind, gruppe, heute, onSave, onClose }: { kind: Kind; gruppe: Gruppe; heute: string; onSave: (patch: KindPatch) => Promise<unknown>; onClose: () => void }) {
  const felder = FELDER[gruppe];
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(felder.map((f) => [f.key, kind.werte[f.key]?.wert ?? ""])));
  const [bestaetigt, setBestaetigt] = useState<string[]>([]);
  const save = async () => {
    const werte = aenderungen(kind, form, bestaetigt);
    if (Object.keys(werte).length === 0) return onClose();
    await onSave({ werte });
  };
  const eingabe = (f: Feld) => {
    const props = { value: form[f.key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [f.key]: e.target.value }) };
    if (f.optionen)
      return (
        <select {...props}>
          <option value="">–</option>
          {f.optionen.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    if (f.lang) return <textarea rows={2} maxLength={1000} placeholder={f.key === "allergien" ? "Erste Zeile groß, darunter Hinweise" : undefined} {...props} />;
    return <input type={f.datum ? "date" : "text"} inputMode={f.einheit ? "decimal" : undefined} maxLength={120} autoComplete="off" {...props} />;
  };
  return (
    <Formular title={`${GRUPPEN[gruppe]} · ${kind.name}`} onClose={onClose} onSave={save}>
      <div className={gruppe === "groessen" ? "grid2" : ""}>
        {felder.map((f) => {
          const w = kind.werte[f.key];
          const ok = bestaetigt.includes(f.key);
          return (
            <div key={f.key} className="field">
              <label className="field">
                <span>
                  {f.label}
                  {f.einheit && ` in ${f.einheit}`}
                </span>
                {eingabe(f)}
              </label>
              {gruppe === "groessen" && w && veraltet(w, heute) && form[f.key] === w.wert && (
                <button type="button" className="kind-stimmt" aria-pressed={ok} onClick={() => setBestaetigt(ok ? bestaetigt.filter((k) => k !== f.key) : [...bestaetigt, f.key])}>
                  <i className={`bi ${ok ? "bi-check-circle-fill" : "bi-circle"}`} /> Stimmt noch
                </button>
              )}
            </div>
          );
        })}
      </div>
    </Formular>
  );
}

function FeldDialog({ kind, id, onSave, onClose }: { kind: Kind; id: string | null; onSave: (patch: KindPatch) => Promise<unknown>; onClose: () => void }) {
  const [neueId] = useState(() => crypto.randomUUID());
  const key = id ?? neueId;
  const [form, setForm] = useState(() => kind.felder[key] ?? { titel: "", text: "" });
  return (
    <Formular
      title={id ? form.titel : "Eigenes Feld"}
      frage={`${form.titel} löschen?`}
      onClose={onClose}
      onSave={() => onSave({ felder: { [key]: form } })}
      onDelete={id ? () => onSave({ felder: { [key]: null } }) : undefined}
    >
      <label className="field">
        <span>Titel</span>
        <input value={form.titel} required maxLength={60} placeholder="Einschlafen, Lieblingsessen …" autoComplete="off" onChange={(e) => setForm({ ...form, titel: e.target.value })} />
      </label>
      <label className="field">
        <span>Text</span>
        <textarea rows={3} value={form.text} required maxLength={1000} onChange={(e) => setForm({ ...form, text: e.target.value })} />
      </label>
    </Formular>
  );
}

function KontaktDialog({ kontakt, kind, kinder, onSave, onDelete, onClose }: { kontakt: KindKontakt | null; kind: Kind; kinder: Kind[]; onSave: (fields: Omit<KindKontakt, "id">) => Promise<unknown>; onDelete: (kontakt: KindKontakt) => Promise<unknown>; onClose: () => void }) {
  const [form, setForm] = useState<Omit<KindKontakt, "id">>(() =>
    kontakt
      ? { rolle: kontakt.rolle, name: kontakt.name, adresse: kontakt.adresse, telefon: kontakt.telefon, website: kontakt.website, kinder: kontakt.kinder }
      : { rolle: ROLLEN[0], name: "", adresse: "", telefon: "", website: "", kinder: [kind.id] },
  );
  const [eigene, setEigene] = useState(() => !ROLLEN.includes(form.rolle));
  const text = (key: "name" | "adresse" | "telefon" | "website", label: string, typ = "text") => (
    <label className="field">
      <span>{label}</span>
      <input type={typ} inputMode={key === "website" ? "url" : undefined} autoCapitalize={key === "website" ? "none" : undefined} value={form[key]} maxLength={key === "website" ? 500 : 200} autoComplete="off" onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );
  return (
    <Formular
      title={kontakt ? kontakt.name || kontakt.rolle : "Neuer Kontakt"}
      frage={`${kontakt?.name || kontakt?.rolle} löschen? Der Kontakt verschwindet bei allen Kindern.`}
      onClose={onClose}
      onSave={() => onSave(form)}
      onDelete={kontakt ? () => onDelete(kontakt) : undefined}
    >
      <label className="field">
        <span>Art</span>
        <select
          value={eigene ? "" : form.rolle}
          onChange={(e) => {
            setEigene(!e.target.value);
            setForm({ ...form, rolle: e.target.value });
          }}
        >
          {ROLLEN.map((r) => (
            <option key={r}>{r}</option>
          ))}
          <option value="">Eigene Bezeichnung …</option>
        </select>
      </label>
      {eigene && (
        <label className="field">
          <span>Bezeichnung</span>
          <input value={form.rolle} maxLength={60} required autoComplete="off" onChange={(e) => setForm({ ...form, rolle: e.target.value })} />
        </label>
      )}
      {text("name", "Name")}
      {text("telefon", "Telefon", "tel")}
      {text("adresse", "Adresse")}
      {text("website", "Website")}
      {kinder.length > 1 && (
        <div className="field" role="group" aria-label="Gilt für">
          <span>Gilt für</span>
          <div className="kind-gilt">
            {kinder.map((k) => {
              const an = form.kinder.includes(k.id);
              return (
                <button key={k.id} type="button" className={an ? "an" : ""} aria-pressed={an} onClick={() => setForm({ ...form, kinder: an ? form.kinder.filter((x) => x !== k.id) : [...form.kinder, k.id] })}>
                  <i className={`bi ${an ? "bi-check-circle-fill" : "bi-circle"}`} /> {k.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Formular>
  );
}
