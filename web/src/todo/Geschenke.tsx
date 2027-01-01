import { useEffect, useState, type FormEvent } from "react";

import { errorText, type TodoApi } from "./api";
import { daysUntil, parseIso } from "./dates";
import { Dialog } from "./dialogs";
import {
  boughtIdeas,
  givenIdeas,
  istPrivat,
  linkHost,
  openIdeas,
  personSummary,
  regelLang,
  removeIdea,
  regelText,
  removePerson,
  removeTermin,
  suggestedAnlass,
  terminGruppen,
  stand,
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
import type { GiftData, GiftIdea, GiftPerson, GiftTermin, PersonFelder, Verschenkt } from "./types";

const CACHE = "gifts";
const BASIS = "#/freizeit/geschenke";
const EMPTY: GiftData = { personen: [], anlaesse: [], mitglieder: [] };

type Edit =
  | { kind: "person"; person: GiftPerson | null }
  | { kind: "idea"; person: GiftPerson; idea: GiftIdea }
  | { kind: "give"; person: GiftPerson; idea: GiftIdea }
  | { kind: "termin"; termin: GiftTermin | null }
  | null;

/** Geschenke: pro Person Ideen sammeln und festhalten, was wann verschenkt wurde. */
export function Geschenke({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [data, setData] = useState<GiftData | null>(() => store.cached<GiftData>(CACHE));
  const offen = useUnterseite(); // Person, deren Seite offen ist
  const [reiter, setReiter] = useState<"anlaesse" | "personen">(eingeschraenkt() ? "personen" : "anlaesse");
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const fail = (fallback: string) => (e: unknown) => {
    setMessage(errorText(e, fallback));
    load();
  };

  /** Der Name aus dem Feld oben landet im Formular, dort kommt der Rest dazu. */
  const neu = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setMessage("");
    setEdit(reiter === "personen" ? { kind: "person", person: null } : { kind: "termin", termin: null });
  };
  const schliessen = () => {
    setEdit(null);
    setName("");
  };

  const all = data ?? EMPTY;
  const person = all.personen.find((p) => p.id === offen);

  /** Die Bewertung darf fehlen und später kommen, das Paket springt erst mit ihr auf. */
  const verschenke = (p: GiftPerson, idea: GiftIdea, verschenkt: Verschenkt) => {
    if (verschenkt.gut !== undefined && idea.verschenkt?.gut === undefined) feiern("paket", idea.name, "Verschenkt");
    keep(upsertIdea(all, p.id, { ...idea, verschenkt }));
    api.saveIdea(p.id, idea.id, { verschenkt }).catch(fail("Nicht gespeichert"));
  };

  return (
    <section className="gifts">
      {message && <p className="small muted gift-msg">{message}</p>}
      {person ? (
        <PersonSeite
          key={person.id}
          person={person}
          geburtstag={geburtstagsTermin(person, all)}
          onEdit={() => setEdit({ kind: "person", person })}
          onIdea={(idea) => setEdit({ kind: "idea", person, idea })}
          onGive={(idea) => setEdit({ kind: "give", person, idea })}
          onRate={(idea, verschenkt) => verschenke(person, idea, verschenkt)}
          onBuy={(idea) => {
            keep(upsertIdea(all, person.id, { ...idea, besorgt: true }));
            api.saveIdea(person.id, idea.id, { besorgt: true }).catch(fail("Nicht gespeichert"));
          }}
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
          {!eingeschraenkt() && <Reiter label="Geschenke" value={reiter} onChange={setReiter} tabs={[["anlaesse", "Anlässe"], ["personen", "Personen"]]} />}
          <form className="quick" onSubmit={neu}>
            <i className={`bi ${reiter === "personen" ? "bi-person-plus" : "bi-calendar-plus"}`} />
            <input aria-label={reiter === "personen" ? "Neue Person" : "Neuer Anlass"} placeholder={reiter === "personen" ? "Neue Person" : "Neuer Anlass"} autoComplete="off" enterKeyHint="next" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </form>
          {data === null && <div className="empty">Wird geladen …</div>}
          {data !== null && reiter === "anlaesse" && <Termine data={all} onEdit={(termin) => setEdit({ kind: "termin", termin })} />}
          {reiter === "personen" && data?.personen.length === 0 && <div className="empty">Noch niemand eingetragen</div>}
          {reiter === "personen" && all.personen.map((p) => <PersonKarte key={p.id} person={p} geburtstag={geburtstagsTermin(p, all)} />)}
        </>
      )}

      {edit?.kind === "person" && (
        <PersonDialog
          person={edit.person}
          vorschlag={name.trim()}
          onClose={schliessen}
          onSave={(fields) => {
            schliessen();
            if (edit.person) keep(upsertPerson(all, { ...edit.person, ...fields }));
            // Neu laden: am Geburtstag hängt ein Anlass
            api
              .savePerson(edit.person?.id ?? null, fields)
              .then(load)
              .catch(fail("Nicht gespeichert"));
          }}
          onDelete={(p) => {
            if (!window.confirm(`${p.name} löschen, samt Ideen?`)) return;
            schliessen();
            keep(removePerson(all, p.id));
            window.location.replace(BASIS);
            api.deletePerson(p.id).then(load).catch(fail("Nicht gelöscht"));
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
          vorschlag={name.trim()}
          personen={all.personen}
          onClose={schliessen}
          onSave={(fields) => {
            const id = edit.termin?.id ?? null;
            schliessen();
            setMessage("");
            api
              .saveTermin(id, fields)
              .then((t) => keep(upsertTermin(store.cached<GiftData>(CACHE) ?? all, t)))
              .catch(fail("Nicht gespeichert"));
          }}
          onDelete={(t) => {
            if (!window.confirm(`${t.name} löschen?`)) return;
            schliessen();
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
            verschenke(edit.person, edit.idea, verschenkt);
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

const geburtstagsTermin = (p: GiftPerson, data: GiftData) => data.termine?.find((t) => t.geburtstag === p.id);

function Zeichen({ person }: { person: GiftPerson }) {
  return (
    <>
      {istPrivat(person) && <i className="bi bi-lock gift-hidden" title="Privat" aria-label="Privat" />}
      {person.post && <i className="bi bi-envelope gift-hidden" title="Per Post" aria-label="Per Post" />}
    </>
  );
}

function Reiter<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: [T, string, number?][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg seg-small gift-tabs" role="tablist" aria-label={label}>
      {tabs.map(([id, text, zahl]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} className={value === id ? "active" : ""} onClick={() => onChange(id)}>
          {text}
          {zahl !== undefined && <span> {zahl}</span>}
        </button>
      ))}
    </div>
  );
}

function PersonKarte({ person, geburtstag }: { person: GiftPerson; geburtstag?: GiftTermin }) {
  return (
    <a className="gift-row gift-wahl" href={`${BASIS}/${person.id}`}>
      <Initiale name={person.name} />
      <span className="gift-main">
        <span className="gift-name">
          {person.name} <Zeichen person={person} />
        </span>
        <span className="gift-sub">
          {person.geburtstag ? `Geburtstag ${regelLang(person.geburtstag)} · ` : ""}
          {stand([person])}
        </span>
      </span>
      {geburtstag ? <Tage termin={geburtstag} /> : <i className="bi bi-chevron-right gift-hidden" />}
    </a>
  );
}

function Smileys({ gut, onChange }: { gut?: boolean; onChange: (gut: boolean) => void }) {
  return (
    <div className="gift-smileys" role="radiogroup" aria-label="Kam es gut an?">
      <button type="button" role="radio" aria-checked={gut === true} aria-label="Kam gut an" className="gut" onClick={() => onChange(true)}>
        <i className={`bi bi-emoji-smile${gut ? "-fill" : ""}`} />
      </button>
      <button type="button" role="radio" aria-checked={gut === false} aria-label="Kam nicht gut an" className="schlecht" onClick={() => onChange(false)}>
        <i className={`bi bi-emoji-frown${gut === false ? "-fill" : ""}`} />
      </button>
    </div>
  );
}

type Status = "ideen" | "besorgt" | "verschenkt";

/** Eigene Seite je Person: ein Reiter je Status, die Geschenke als Kacheln. */
function PersonSeite({
  person,
  geburtstag,
  onEdit,
  onIdea,
  onBuy,
  onGive,
  onRate,
  onAdd,
}: {
  person: GiftPerson;
  geburtstag?: GiftTermin;
  onEdit: () => void;
  onIdea: (idea: GiftIdea) => void;
  onBuy: (idea: GiftIdea) => void;
  onGive: (idea: GiftIdea) => void;
  onRate: (idea: GiftIdea, v: Verschenkt) => void;
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [status, setStatus] = useState<Status>("ideen");
  const listen = { ideen: openIdeas(person), besorgt: boughtIdeas(person), verschenkt: givenIdeas(person) };
  const tage = geburtstag && daysUntil(geburtstag.naechster);
  return (
    <>
      <a className="es-zurueck" href={BASIS}>
        <i className="bi bi-chevron-left" /> Geschenke
      </a>
      <div className="gift-kopf">
        <Initiale name={person.name} />
        <div className="gift-main">
          <h2 className="gift-name">
            {person.name} <Zeichen person={person} />
          </h2>
          <span className="gift-sub">
            {person.geburtstag ? `Geburtstag ${regelLang(person.geburtstag)}` : personSummary(person)}
            {tage !== undefined && ` · ${tage <= 0 ? "heute" : tage === 1 ? "morgen" : `${tage} Tage`}`}
          </span>
        </div>
        <button type="button" className="gift-give" aria-label={`${person.name} bearbeiten`} onClick={onEdit}>
          <i className="bi bi-three-dots" />
        </button>
      </div>
      <Reiter
        label="Status"
        value={status}
        onChange={setStatus}
        tabs={[
          ["ideen", "Ideen", listen.ideen.length],
          ["besorgt", "Besorgt", listen.besorgt.length],
          ["verschenkt", "Verschenkt", listen.verschenkt.length],
        ]}
      />
      {status === "ideen" && (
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
      )}
      {status !== "ideen" && listen[status].length === 0 && <div className="empty">Noch nichts {status}</div>}
      <div className="gift-kacheln">
        {listen[status].map((i) => (
          <div key={i.id} className="gift-kachel">
            <button type="button" className="gift-main" onClick={() => onIdea(i)}>
              <span className="gift-title">{i.name}</span>
              <span className={i.verschenkt ? "" : "gift-notiz"}>{i.verschenkt ? verschenktText(i) : i.notiz || linkHost(i.link)}</span>
            </button>
            <span className="gift-tun">
              {i.link && (
                <a href={i.link} target="_blank" rel="noopener noreferrer" aria-label="Link öffnen">
                  <i className="bi bi-box-arrow-up-right" />
                </a>
              )}
              {status === "ideen" && (
                <button type="button" aria-label={`${i.name} besorgt`} onClick={() => onBuy(i)}>
                  <i className="bi bi-bag-plus" />
                </button>
              )}
              {i.verschenkt?.gut !== undefined && (
                <span className={`gift-ankam ${i.verschenkt.gut ? "gut" : "schlecht"}`} role="img" aria-label={i.verschenkt.gut ? "Kam gut an" : "Kam nicht gut an"}>
                  <i className={`bi ${i.verschenkt.gut ? "bi-emoji-smile" : "bi-emoji-frown"}`} />
                </span>
              )}
              {status === "besorgt" && (
                <button type="button" aria-label={`${i.name} verschenkt`} onClick={() => onGive(i)}>
                  <i className="bi bi-gift" />
                </button>
              )}
            </span>
            {i.verschenkt && i.verschenkt.gut === undefined && <Smileys onChange={(gut) => i.verschenkt && onRate(i, { ...i.verschenkt, gut })} />}
          </div>
        ))}
      </div>
    </>
  );
}

const MONATE = Array.from({ length: 12 }, (_, m) => new Date(2024, m, 1).toLocaleDateString("de-DE", { month: "long" }));
const zwei = (n: number) => String(n).padStart(2, "0");

function PersonDialog({
  person,
  vorschlag,
  onSave,
  onDelete,
  onClose,
}: {
  person: GiftPerson | null;
  vorschlag: string;
  onSave: (fields: PersonFelder) => void;
  onDelete: (p: GiftPerson) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(person?.name ?? vorschlag);
  const [post, setPost] = useState(!!person?.post);
  const [privat, setPrivat] = useState(!!person && istPrivat(person));
  const [monat, setMonat] = useState(Number(person?.geburtstag?.slice(0, 2) ?? 0));
  const [tag, setTag] = useState(Number(person?.geburtstag?.slice(3) ?? 0));
  const [unbekannt, setUnbekannt] = useState(!!person && !person.geburtstag);
  const darfPrivat = !person || person.eigen;
  const tage = new Date(2024, monat || 1, 0).getDate();
  return (
    <Dialog title={person?.name ?? "Neue Person"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onSave({
            name: name.trim(),
            post,
            // „Privat“ löst das alte „Vor … verbergen“ ab
            ...(darfPrivat ? { privat, hiddenFrom: [] } : {}),
            ...(eingeschraenkt() ? {} : { geburtstag: unbekannt ? null : `${zwei(monat)}-${zwei(Math.min(tag, tage))}` }),
          });
        }}
      >
        <label className="field">
          <span>Name</span>
          <input value={name} required maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        {!eingeschraenkt() && (
          <div className="field">
            <span>Geburtstag</span>
            {!unbekannt && (
              <div className="gift-geburtstag">
                <select aria-label="Tag" required value={tag ? Math.min(tag, tage) : ""} onChange={(e) => setTag(Number(e.target.value))}>
                  <option value="">Tag</option>
                  {Array.from({ length: tage }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}.
                    </option>
                  ))}
                </select>
                <select aria-label="Monat" required value={monat || ""} onChange={(e) => setMonat(Number(e.target.value))}>
                  <option value="">Monat</option>
                  {MONATE.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <label className="gift-check">
              <input type="checkbox" checked={unbekannt} onChange={(e) => setUnbekannt(e.target.checked)} />
              Weiß ich nicht
            </label>
          </div>
        )}
        <div className="field">
          <span>Versand</span>
          <label className="gift-check">
            <input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} />
            Per Post
          </label>
        </div>
        {darfPrivat && (
          <div className="field">
            <span>Privat</span>
            <label className="gift-check">
              <input type="checkbox" checked={privat} onChange={(e) => setPrivat(e.target.checked)} />
              Nur ich sehe diese Liste
            </label>
          </div>
        )}
        <div className="actions">
          {person && (
            <button type="button" className="btn danger" onClick={() => onDelete(person)}>
              Löschen
            </button>
          )}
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
  onSave: (fields: Pick<GiftIdea, "name" | "link" | "notiz" | "besorgt" | "verschenkt">) => void;
  onGive: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({ name: idea.name, link: idea.link, notiz: idea.notiz });
  const [status, setStatus] = useState<Status>(idea.verschenkt ? "verschenkt" : idea.besorgt ? "besorgt" : "ideen");
  return (
    <Dialog title={`Für ${person.name}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) onSave({ ...form, name: form.name.trim(), link: form.link.trim(), besorgt: status === "besorgt", verschenkt: status === "verschenkt" ? idea.verschenkt : null });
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
        <div className="field">
          <span>Status{status === "verschenkt" && ` · ${verschenktText(idea)}`}</span>
          <Reiter
            label="Status"
            value={status}
            onChange={(s) => (s === "verschenkt" ? onGive() : setStatus(s))}
            tabs={[
              ["ideen", "Idee"],
              ["besorgt", "Besorgt"],
              ["verschenkt", "Verschenkt"],
            ]}
          />
        </div>
        <div className="actions">
          <button type="button" className="btn danger" onClick={onDelete}>
            Löschen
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
  onSave: (v: Verschenkt) => void;
  onClose: () => void;
}) {
  const [anlass, setAnlass] = useState(() => idea.verschenkt?.anlass ?? suggestedAnlass(person));
  const [gut, setGut] = useState(idea.verschenkt?.gut);
  const thisYear = new Date().getFullYear();
  const [jahr, setJahr] = useState(Number(idea.verschenkt?.datum.slice(0, 4) ?? thisYear));
  return (
    <Dialog title="Verschenkt" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (anlass.trim()) onSave({ anlass: anlass.trim(), datum: String(jahr), gut });
        }}
      >
        <h2>{idea.name}</h2>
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
        <div className="field">
          <span>Kam es gut an?</span>
          <Smileys gut={gut} onChange={setGut} />
        </div>
        <div className="actions">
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

/** Anfangsbuchstaben der Beschenkten, ab fünf mit „+3“. */
function Kreise({ personen }: { personen: GiftPerson[] }) {
  const zeigen = personen.length > 4 ? 3 : 4;
  return (
    <span className="gift-kreise">
      {personen.slice(0, zeigen).map((p) => (
        <Initiale key={p.id} name={p.name} />
      ))}
      {personen.length > zeigen && <span className="gift-kreis">+{personen.length - zeigen}</span>}
    </span>
  );
}

/** Der nächste Anlass groß mit Countdown, alle bis 30 Tage danach als kleine Karten, der Rest eingeklappt. */
function Termine({ data, onEdit }: { data: GiftData; onEdit: (t: GiftTermin) => void }) {
  const { erster, bald, weitere } = terminGruppen(data.termine ?? []);
  const [offen, setOffen] = useState(false);
  const wer = (t: GiftTermin) => data.personen.filter((p) => t.personen.includes(p.id));
  // Der Geburtstag gehört zur Person, alles andere ist ein eigener Anlass
  const oeffnen = (t: GiftTermin) => {
    if (t.geburtstag) window.location.hash = `${BASIS}/${t.geburtstag}`;
    else onEdit(t);
  };
  return (
    <>
      {erster ? (
        <button type="button" className="gift-held" onClick={() => oeffnen(erster)}>
          <Tage termin={erster} />
          <span className="gift-main">
            <span className="gift-name">{erster.name}</span>
            <span>{langesDatum(erster)}</span>
            <span className="gift-fuer">
              <Kreise personen={wer(erster)} />
              {stand(wer(erster))}
            </span>
          </span>
        </button>
      ) : (
        <div className="empty">Noch keine Anlässe</div>
      )}
      {bald.map((t) => (
        <button key={t.id} type="button" className="gift-row gift-bald" onClick={() => oeffnen(t)}>
          <Tage termin={t} />
          <span className="gift-main">
            <span className="gift-name">{t.name}</span>
            <span className="gift-sub">
              {langesDatum(t)} · {stand(wer(t))}
            </span>
          </span>
          <Kreise personen={wer(t)} />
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
              <button key={t.id} type="button" className="gift-zeile" onClick={() => oeffnen(t)}>
                <b>{terminTag(t)}</b>
                <span className="gift-title">{t.name}</span>
                {!t.geburtstag && <span className="gift-wer">{terminPersonen(t, data)}</span>}
              </button>
            ))}
        </section>
      )}
    </>
  );
}

function TerminDialog({
  termin,
  vorschlag,
  personen,
  onSave,
  onDelete,
  onClose,
}: {
  termin: GiftTermin | null;
  vorschlag: string;
  personen: GiftPerson[];
  onSave: (fields: Pick<GiftTermin, "name" | "regel" | "personen">) => void;
  onDelete: (t: GiftTermin) => void;
  onClose: () => void;
}) {
  const year = new Date().getFullYear();
  const [name, setName] = useState(termin?.name ?? vorschlag);
  const fest = !termin || termin.regel.includes("-");
  const [art, setArt] = useState(fest ? "datum" : termin.regel);
  const [datum, setDatum] = useState(termin && fest ? `${year}-${termin.regel}` : "");
  const [picked, setPicked] = useState(termin?.personen ?? []);
  return (
    <Dialog title={termin ? "Anlass" : "Neuer Anlass"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const regel = art === "datum" ? datum.slice(5) : art;
          if (name.trim() && regel) onSave({ name: name.trim(), regel, personen: picked });
        }}
      >
        <label className="field">
          <span>Anlass</span>
          <input value={name} required maxLength={40} placeholder="Weihnachten, Jahrestag …" onChange={(e) => setName(e.target.value)} />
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
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}
