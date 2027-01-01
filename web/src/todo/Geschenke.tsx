import { useEffect, useState, type FormEvent } from "react";

import { errorText, type TodoApi } from "./api";
import { daysUntil, parseIso } from "./dates";
import { Dialog } from "./dialogs";
import {
  givenIdeas,
  hiddenText,
  hideOptions,
  linkHost,
  openIdeas,
  personSummary,
  removeIdea,
  regelText,
  removePerson,
  removeTermin,
  suggestedAnlass,
  terminGruppen,
  terminIdeen,
  terminPersonen,
  terminTag,
  upsertIdea,
  upsertPerson,
  upsertTermin,
  verschenktText,
} from "./geschenke";
import { useUnterseite } from "../Einstellungsliste";
import { feiern } from "../erfolg";
import { eingeschraenkt } from "../rechte";
import type { TodoStore } from "./store";
import type { GiftData, GiftIdea, GiftPerson, GiftTermin } from "./types";

const CACHE = "gifts";
const BASIS = "#/freizeit/geschenke";
const EMPTY: GiftData = { personen: [], anlaesse: [], mitglieder: [] };

type Edit =
  | { kind: "person"; person: GiftPerson }
  | { kind: "idea"; person: GiftPerson; idea: GiftIdea }
  | { kind: "give"; person: GiftPerson; idea: GiftIdea }
  | { kind: "termin"; termin: GiftTermin | null }
  | null;

/** Geschenke: pro Person Ideen sammeln und festhalten, was wann verschenkt wurde. */
export function Geschenke({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [data, setData] = useState<GiftData | null>(() => store.cached<GiftData>(CACHE));
  const offen = useUnterseite(); // Person, deren Seite offen ist
  const [me, setMe] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<Edit>(null);
  const [message, setMessage] = useState("");

  const keep = (next: GiftData) => {
    setData(next);
    store.remember(CACHE, next);
  };
  const load = () => {
    api
      .gifts()
      .then(keep)
      .catch(() => setMessage((m) => m || "Liste nicht erreichbar."));
  };

  useEffect(() => {
    load();
    api
      .user()
      .then(setMe)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const fail = (fallback: string) => (e: unknown) => {
    setMessage(errorText(e, fallback));
    load();
  };

  const addPerson = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    setName("");
    setMessage("");
    api
      .addPerson(n)
      .then((p) => {
        keep(upsertPerson(data ?? EMPTY, p));
        window.location.hash = `${BASIS}/${p.id}`;
      })
      .catch(fail("Person konnte nicht angelegt werden."));
  };

  const all = data ?? EMPTY;
  const person = all.personen.find((p) => p.id === offen);

  return (
    <section className="gifts">
      {message && <p className="small muted gift-msg">{message}</p>}
      {person ? (
        <PersonSeite
          key={person.id}
          person={person}
          hidden={hiddenText(person, all)}
          onEdit={() => setEdit({ kind: "person", person })}
          onIdea={(idea) => setEdit({ kind: "idea", person, idea })}
          onGive={(idea) => setEdit({ kind: "give", person, idea })}
          onAdd={(ideaName) => {
            setMessage("");
            api
              .addIdea(person.id, { name: ideaName })
              .then((idea) => keep(upsertIdea(all, person.id, idea)))
              .catch(fail("Nicht gespeichert"));
          }}
        />
      ) : (
        <>
          <form className="quick" onSubmit={addPerson}>
            <i className="bi bi-person-plus" />
            <input aria-label="Person hinzufügen" placeholder="Person hinzufügen" autoComplete="off" enterKeyHint="done" value={name} onChange={(e) => setName(e.target.value)} />
          </form>
          {data === null && <div className="empty">Wird geladen …</div>}
          {data !== null && !eingeschraenkt() && <Termine data={all} onEdit={(termin) => setEdit({ kind: "termin", termin })} />}
          {data?.personen.length === 0 && <div className="empty">Noch niemand eingetragen</div>}
          {all.personen.length > 0 && (
            <div className="section-head static">
              <span>Personen</span>
              <span className="rule" />
            </div>
          )}
          {all.personen.map((p) => (
            <a key={p.id} className="gift-row gift-wahl" href={`${BASIS}/${p.id}`}>
              <Initiale name={p.name} />
              <span className="gift-main">
                <span className="gift-name">
                  {p.name} <Zeichen person={p} hidden={hiddenText(p, all)} />
                </span>
                <span className="gift-sub">{personSummary(p)}</span>
              </span>
              <i className="bi bi-chevron-right gift-hidden" />
            </a>
          ))}
        </>
      )}

      {edit?.kind === "person" && (
        <PersonDialog
          person={edit.person}
          options={hideOptions(all, me)}
          onClose={() => setEdit(null)}
          onSave={(fields) => {
            setEdit(null);
            keep(upsertPerson(all, { ...edit.person, ...fields }));
            api
              .savePerson(edit.person.id, fields)
              .then((p) => keep(upsertPerson(store.cached<GiftData>(CACHE) ?? all, p)))
              .catch(fail("Nicht gespeichert"));
          }}
          onDelete={() => {
            if (!window.confirm(`${edit.person.name} löschen, samt Ideen?`)) return;
            setEdit(null);
            keep(removePerson(all, edit.person.id));
            window.location.replace(BASIS);
            api.deletePerson(edit.person.id).catch(fail("Nicht gelöscht"));
          }}
        />
      )}
      {edit?.kind === "idea" && (
        <IdeaDialog
          person={edit.person}
          idea={edit.idea}
          onClose={() => setEdit(null)}
          onSave={(fields) => {
            setEdit(null);
            keep(upsertIdea(all, edit.person.id, { ...edit.idea, ...fields }));
            api
              .saveIdea(edit.person.id, edit.idea.id, fields)
              .then((idea) => keep(upsertIdea(store.cached<GiftData>(CACHE) ?? all, edit.person.id, idea)))
              .catch(fail("Nicht gespeichert"));
          }}
          onGive={() => setEdit({ kind: "give", person: edit.person, idea: edit.idea })}
          onDelete={() => {
            if (!window.confirm(`${edit.idea.name} löschen?`)) return;
            setEdit(null);
            keep(removeIdea(all, edit.person.id, edit.idea.id));
            api.deleteIdea(edit.person.id, edit.idea.id).catch(fail("Nicht gelöscht"));
          }}
        />
      )}
      {edit?.kind === "termin" && (
        <TerminDialog
          termin={edit.termin}
          personen={all.personen}
          onClose={() => setEdit(null)}
          onSave={(fields) => {
            const id = edit.termin?.id ?? null;
            setEdit(null);
            setMessage("");
            api
              .saveTermin(id, fields)
              .then((t) => keep(upsertTermin(store.cached<GiftData>(CACHE) ?? all, t)))
              .catch(fail("Nicht gespeichert"));
          }}
          onDelete={(t) => {
            if (!window.confirm(`${t.name} löschen?`)) return;
            setEdit(null);
            keep(removeTermin(all, t.id));
            api.deleteTermin(t.id).catch(fail("Nicht gelöscht"));
          }}
        />
      )}
      {edit?.kind === "give" && (
        <GiveDialog
          person={edit.person}
          idea={edit.idea}
          anlaesse={all.anlaesse}
          onClose={() => setEdit(null)}
          onSave={(verschenkt) => {
            setEdit(null);
            feiern("paket", edit.idea.name, "Verschenkt");
            keep(upsertIdea(all, edit.person.id, { ...edit.idea, verschenkt }));
            api.saveIdea(edit.person.id, edit.idea.id, { verschenkt }).catch(fail("Nicht gespeichert"));
          }}
        />
      )}
    </section>
  );
}

const Initiale = ({ name }: { name: string }) => (
  <span className="gift-kreis" aria-hidden="true">
    {[...name][0]?.toUpperCase()}
  </span>
);

function Zeichen({ person, hidden }: { person: GiftPerson; hidden: string }) {
  return (
    <>
      {hidden && <i className="bi bi-eye-slash gift-hidden" title={hidden} aria-label={hidden} />}
      {person.privat && <i className="bi bi-lock gift-hidden" title="Privat" aria-label="Privat" />}
      {person.post && <i className="bi bi-envelope gift-hidden" title="Per Post" aria-label="Per Post" />}
    </>
  );
}

/** Eigene Seite je Person: Ideen sammeln, darunter das Verschenkte. */
function PersonSeite({
  person,
  hidden,
  onEdit,
  onIdea,
  onGive,
  onAdd,
}: {
  person: GiftPerson;
  hidden: string;
  onEdit: () => void;
  onIdea: (idea: GiftIdea) => void;
  onGive: (idea: GiftIdea) => void;
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const ideas = openIdeas(person);
  const given = givenIdeas(person);
  return (
    <>
      <a className="es-zurueck" href={BASIS}>
        <i className="bi bi-chevron-left" /> Geschenke
      </a>
      <div className="gift-kopf">
        <Initiale name={person.name} />
        <div className="gift-main">
          <h2 className="gift-name">
            {person.name} <Zeichen person={person} hidden={hidden} />
          </h2>
          <span className="gift-sub">{hidden || personSummary(person)}</span>
        </div>
        <button type="button" className="gift-give" aria-label={`${person.name} bearbeiten`} onClick={onEdit}>
          <i className="bi bi-three-dots" />
        </button>
      </div>
          <form
            className="quick dashed"
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim();
              if (!n) return;
              setName("");
              onAdd(n);
            }}
          >
            <i className="bi bi-plus-lg" />
            <input aria-label={`Idee für ${person.name}`} placeholder={`Idee für ${person.name}`} autoComplete="off" enterKeyHint="done" value={name} onChange={(e) => setName(e.target.value)} />
          </form>
          {ideas.map((i) => (
            <div key={i.id} className="gift-row">
              <button type="button" className="gift-main" onClick={() => onIdea(i)}>
                <span className="gift-title">{i.name}</span>
                {(i.link || i.notiz) && (
                  <span className="gift-sub">
                    {i.link && (
                      <span className="mono">
                        <i className="bi bi-link-45deg" /> {linkHost(i.link)}
                      </span>
                    )}
                    {i.notiz && <span className="gift-notiz">{i.notiz}</span>}
                  </span>
                )}
              </button>
              {i.link && (
                <a className="more gift-link" href={i.link} target="_blank" rel="noopener noreferrer" aria-label="Link öffnen">
                  <i className="bi bi-box-arrow-up-right" />
                </a>
              )}
              <button type="button" className="gift-give" aria-label="Verschenkt" onClick={() => onGive(i)}>
                <i className="bi bi-gift" />
              </button>
            </div>
          ))}
          {given.length > 0 && (
            <>
              <div className="section-head static gift-given-head">
                <span>Verschenkt</span>
                <span className="mono muted">{given.length}</span>
                <span className="rule" />
              </div>
              {given.map((i) => (
                <button key={i.id} type="button" className="gift-row given" onClick={() => onIdea(i)}>
                  <span className="tick">
                    <i className="bi bi-check-lg" />
                  </span>
                  <span className="gift-main">
                    <span className="gift-title">{i.name}</span>
                    <span className="gift-sub mono">{verschenktText(i)}</span>
                  </span>
                </button>
              ))}
            </>
          )}
    </>
  );
}

function PersonDialog({
  person,
  options,
  onSave,
  onDelete,
  onClose,
}: {
  person: GiftPerson;
  options: { id: string; name: string }[];
  onSave: (fields: { name: string; hiddenFrom: string[]; post: boolean; privat?: boolean }) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(person.name);
  const [hidden, setHidden] = useState(person.hiddenFrom);
  const [post, setPost] = useState(!!person.post);
  const [privat, setPrivat] = useState(!!person.privat);
  return (
    <Dialog title={person.name} small onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave({ name: name.trim(), hiddenFrom: hidden, post, ...(person.eigen ? { privat } : {}) });
        }}
      >
        <label className="field">
          <span>Name</span>
          <input value={name} required maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span>Versand</span>
          <label className="gift-check">
            <input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} />
            Per Post
          </label>
        </div>
        {person.eigen && (
          <div className="field">
            <span>Privat</span>
            <label className="gift-check">
              <input type="checkbox" checked={privat} onChange={(e) => setPrivat(e.target.checked)} />
              Nur ich sehe diese Liste
            </label>
          </div>
        )}
        {options.length > 0 && !privat && (
          <div className="field">
            <span>Sichtbarkeit</span>
            {options.map((m) => (
              <label key={m.id} className="gift-check">
                <input
                  type="checkbox"
                  checked={hidden.includes(m.id)}
                  onChange={(e) => setHidden(e.target.checked ? [...hidden, m.id] : hidden.filter((x) => x !== m.id))}
                />
                Vor {m.name} verbergen
              </label>
            ))}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn danger" onClick={onDelete}>
            Löschen
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function IdeaDialog({
  person,
  idea,
  onSave,
  onGive,
  onDelete,
  onClose,
}: {
  person: GiftPerson;
  idea: GiftIdea;
  onSave: (fields: Pick<GiftIdea, "name" | "link" | "notiz" | "verschenkt">) => void;
  onGive: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({ name: idea.name, link: idea.link, notiz: idea.notiz });
  const [verschenkt, setVerschenkt] = useState(idea.verschenkt);
  return (
    <Dialog title={`Für ${person.name}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) onSave({ ...form, name: form.name.trim(), link: form.link.trim(), verschenkt });
        }}
      >
        <label className="field">
          <span>Geschenkidee</span>
          <input value={form.name} required maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="field">
          <span>Link</span>
          <input type="url" inputMode="url" placeholder="https://…" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} />
        </label>
        <label className="field">
          <span>Notiz</span>
          <textarea rows={3} value={form.notiz} placeholder="Größe, Farbe, wo gesehen …" onChange={(e) => setForm({ ...form, notiz: e.target.value })} />
        </label>
        {verschenkt ? (
          <div className="gift-done">
            <i className="bi bi-gift" />
            <span>
              Verschenkt: {verschenkt.anlass}, {verschenkt.datum.slice(0, 4)}
            </span>
            <button type="button" className="link-btn" onClick={() => setVerschenkt(null)}>
              Zurücknehmen
            </button>
          </div>
        ) : (
          <button type="button" className="ghost-btn gift-give-btn" onClick={onGive}>
            <i className="bi bi-gift" /> Als verschenkt markieren
          </button>
        )}
        <div className="actions">
          <button type="button" className="btn danger" onClick={onDelete}>
            Löschen
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function GiveDialog({
  person,
  idea,
  anlaesse,
  onSave,
  onClose,
}: {
  person: GiftPerson;
  idea: GiftIdea;
  anlaesse: string[];
  onSave: (v: { anlass: string; datum: string }) => void;
  onClose: () => void;
}) {
  const [anlass, setAnlass] = useState(() => suggestedAnlass(person));
  const thisYear = new Date().getFullYear();
  const [jahr, setJahr] = useState(thisYear);
  return (
    <Dialog title={`${idea.name} verschenkt`} small onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (anlass.trim()) onSave({ anlass: anlass.trim(), datum: String(jahr) });
        }}
      >
        <div className="field">
          <span>Anlass</span>
          <div className="chips gift-anlaesse">
            {anlaesse.map((a) => (
              <button key={a} type="button" className={`chip-btn${a === anlass ? " picked" : ""}`} onClick={() => setAnlass(a)}>
                {a}
              </button>
            ))}
          </div>
          <input aria-label="Anlass" placeholder="Anderer Anlass" value={anlass} maxLength={40} required onChange={(e) => setAnlass(e.target.value)} />
        </div>
        <div className="field">
          <span>Jahr</span>
          <div className="gift-jahr">
            <button type="button" className="btn" aria-label="Jahr früher" onClick={() => setJahr(jahr - 1)}>
              <i className="bi bi-chevron-left" />
            </button>
            <strong className="mono">{jahr}</strong>
            <button type="button" className="btn" aria-label="Jahr später" disabled={jahr >= thisYear} onClick={() => setJahr(jahr + 1)}>
              <i className="bi bi-chevron-right" />
            </button>
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Tage({ termin }: { termin: GiftTermin }) {
  const tage = Math.max(0, daysUntil(termin.naechster));
  return (
    <span className="gift-tage">
      {tage === 0 ? (
        "Heute"
      ) : (
        <>
          <b>{tage}</b> {tage === 1 ? "Tag" : "Tage"}
        </>
      )}
    </span>
  );
}

const langesDatum = (t: GiftTermin) => parseIso(t.naechster).toLocaleDateString("de-DE", { day: "numeric", month: "long" });

/** Der nächste Anlass groß mit Countdown, alle bis 30 Tage danach als kleine Karten, der Rest eingeklappt. */
function Termine({ data, onEdit }: { data: GiftData; onEdit: (t: GiftTermin | null) => void }) {
  const { erster, bald, weitere } = terminGruppen(data.termine ?? []);
  const [offen, setOffen] = useState(false);
  return (
    <>
      <div className="section-head static">
        <span>Anlässe</span>
        <span className="rule" />
        <button type="button" className="gift-give" aria-label="Anlass hinzufügen" onClick={() => onEdit(null)}>
          <i className="bi bi-plus-lg" />
        </button>
      </div>
      {erster ? (
        <button type="button" className="gift-held" onClick={() => onEdit(erster)}>
          <Tage termin={erster} />
          <span className="gift-main">
            <span className="gift-name">{erster.name}</span>
            <span>{langesDatum(erster)}</span>
            <span>{terminIdeen(erster, data)}</span>
          </span>
        </button>
      ) : (
        <div className="small muted">Noch keine Anlässe. Mit + anlegen.</div>
      )}
      {bald.map((t) => (
        <button key={t.id} type="button" className="gift-row gift-bald" onClick={() => onEdit(t)}>
          <Tage termin={t} />
          <span className="gift-main">
            <span className="gift-name">{t.name}</span>
            <span className="gift-sub">
              {langesDatum(t)} · {terminPersonen(t, data)}
            </span>
          </span>
        </button>
      ))}
      {weitere.length > 0 && (
        <section className={`due-group${offen ? "" : " collapsed"}`}>
          <button type="button" className="section-head" aria-expanded={offen} onClick={() => setOffen(!offen)}>
            <span>Weitere</span>
            <span className="mono muted">{weitere.length}</span>
            <span className="rule" />
            <i className="bi bi-chevron-down chevron" />
          </button>
          {offen &&
            weitere.map((t) => (
              <button key={t.id} type="button" className="gift-zeile" onClick={() => onEdit(t)}>
                <b>{terminTag(t)}</b>
                <span className="gift-title">{t.name}</span>
                <span className="gift-wer">{terminPersonen(t, data)}</span>
              </button>
            ))}
        </section>
      )}
    </>
  );
}

function TerminDialog({
  termin,
  personen,
  onSave,
  onDelete,
  onClose,
}: {
  termin: GiftTermin | null;
  personen: GiftPerson[];
  onSave: (fields: Pick<GiftTermin, "name" | "regel" | "personen">) => void;
  onDelete: (t: GiftTermin) => void;
  onClose: () => void;
}) {
  const year = new Date().getFullYear();
  const [name, setName] = useState(termin?.name ?? "");
  const fest = !termin || termin.regel.includes("-");
  const [art, setArt] = useState(fest ? "datum" : termin.regel);
  const [datum, setDatum] = useState(termin && fest ? `${year}-${termin.regel}` : "");
  const [picked, setPicked] = useState(termin?.personen ?? []);
  return (
    <Dialog title={termin?.name ?? "Neuer Anlass"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const regel = art === "datum" ? datum.slice(5) : art;
          if (name.trim() && regel) onSave({ name: name.trim(), regel, personen: picked });
        }}
      >
        <label className="field">
          <span>Anlass</span>
          <input value={name} required maxLength={40} placeholder="Weihnachten, Geburtstag Rosa …" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span>Datum (jedes Jahr){termin && ` · ${regelText(termin.regel)}`}</span>
          <div className="chips gift-anlaesse">
            {[
              ["datum", "Festes Datum"],
              ["ostern", "Ostern"],
              ["muttertag", "Muttertag"],
            ].map(([k, label]) => (
              <button key={k} type="button" className={`chip-btn${art === k ? " picked" : ""}`} onClick={() => setArt(k)}>
                {label}
              </button>
            ))}
          </div>
          {art === "datum" && <input type="date" aria-label="Datum" required value={datum} onChange={(e) => setDatum(e.target.value)} />}
        </div>
        <div className="field">
          <span>Wen beschenke ich?</span>
          {personen.map((p) => (
            <label key={p.id} className="gift-check">
              <input
                type="checkbox"
                checked={picked.includes(p.id)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))}
              />
              {p.name}
            </label>
          ))}
          {personen.length === 0 && <span className="small muted">Erst Personen anlegen.</span>}
        </div>
        <p className="small muted">To-do kommt 2 Monate vorher</p>
        <div className="actions">
          {termin && (
            <button type="button" className="btn danger" onClick={() => onDelete(termin)}>
              Löschen
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}
