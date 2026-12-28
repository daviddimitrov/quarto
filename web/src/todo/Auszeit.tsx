import { useState, useSyncExternalStore } from "react";

import { errorText, type TodoApi } from "./api";
import { ART_ICON, ART_NAME, auszeitVon, ersterImMonat, getippt, laeuft, monatsTage, monatWeiter, schritte, stehtAn, zeitText, type Art, type Wahl, type Zeit } from "./auszeit";
import { isoDate, parseIso, startOfToday } from "./dates";
import { Sheet } from "./Gluecksmomente";
import type { TodoStore } from "./store";
import type { Profile, Task } from "./types";
import "./tagebuch.css";
import "./auszeit.css";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";
const ARTEN: Art[] = ["vacation", "travel"];
const AUSWAHL: { arten: Art[]; name: string; text: string; icon: string }[] = [
  { arten: ["vacation"], name: "Urlaub", text: "Arbeit pausiert", icon: ART_ICON.vacation },
  { arten: ["travel"], name: "Reise", text: "Was nur zu Hause geht, pausiert", icon: ART_ICON.travel },
  { arten: ["vacation", "travel"], name: "Beides", text: "Arbeit und Zuhause pausieren", icon: "bi-suitcase2" },
];
const monatName = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" });
const tagName = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric" });

function Kalender({ wahl, onTipp }: { wahl: Wahl; onTipp: (tag: string) => void }) {
  const heute = isoDate(startOfToday());
  const [monat, setMonat] = useState(ersterImMonat(wahl?.von ?? heute));
  const klasse = (tag: string) => {
    const von = tag === wahl?.von;
    const bis = tag === (wahl?.bis ?? wahl?.von);
    if (von || bis) return `${von ? "von" : ""} ${bis ? "bis" : ""}`;
    if (wahl?.bis && tag > wahl.von && tag < wahl.bis) return "drin";
    return tag < heute ? "alt" : "";
  };
  return (
    <div className="az-kal">
      <div className="az-monat">
        <button type="button" aria-label="Voriger Monat" onClick={() => setMonat(monatWeiter(monat, -1))}>
          <i className="bi bi-chevron-left" />
        </button>
        <b aria-live="polite">{monatName.format(parseIso(monat))}</b>
        <button type="button" aria-label="Nächster Monat" onClick={() => setMonat(monatWeiter(monat, 1))}>
          <i className="bi bi-chevron-right" />
        </button>
      </div>
      <div className="az-gitter">
        {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((d) => (
          <small key={d}>{d}</small>
        ))}
        {monatsTage(monat).map((tag, i) =>
          tag ? (
            <button key={tag} type="button" className={klasse(tag)} aria-label={tagName.format(parseIso(tag))} aria-current={tag === heute ? "date" : undefined} aria-pressed={tag === wahl?.von || tag === wahl?.bis} onClick={() => onTipp(tag)}>
              {Number(tag.slice(8))}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  );
}

/** Seite für Seite: Urlaub, Reise oder beides, je ein Zeitraum, dann je To-do „nur zu Hause?“. */
function AuszeitWizard({ profile, tasks, api, onSaved, onClose }: { profile: Profile | null; tasks: Task[]; api: TodoApi; onSaved: () => Promise<void>; onClose: () => void }) {
  const [arten, setArten] = useState<Art[]>([]);
  const [zeiten, setZeiten] = useState<Record<Art, Wahl>>(() => ({ vacation: auszeitVon(profile, "vacation"), travel: auszeitVon(profile, "travel") }));
  const [nr, setNr] = useState(0);
  const [karte, setKarte] = useState(0);
  const [zuhause, setZuhause] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fragen = stehtAn(tasks, zeiten.travel?.bis ?? "");
  const folge = schritte(arten, fragen.length);
  const schritt = folge[nr];
  const frage = fragen[karte];
  const bleibt = (t: Task) => zuhause[t.id] ?? !!t.zuhause;
  const pausiert = fragen.filter(bleibt);

  const weiter = () => {
    // Die Reise liegt meist im Urlaub: dessen Zeitraum ist schon eingetragen, ein Tipp wählt neu
    if (schritt === "vacation" && arten.includes("travel") && !zeiten.travel) setZeiten({ ...zeiten, travel: zeiten.vacation });
    setKarte(0);
    setNr(nr + 1);
  };
  const zurueck = () => {
    if (schritt === "zuhause" && karte > 0) return setKarte(karte - 1);
    setKarte(folge[nr - 1] === "zuhause" ? fragen.length - 1 : 0);
    setNr(nr - 1);
  };
  const antworten = (ja: boolean) => {
    setZuhause({ ...zuhause, [frage.id]: ja });
    if (karte + 1 < fragen.length) setKarte(karte + 1);
    else weiter();
  };
  const speichern = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.setAuszeit({ ...Object.fromEntries(arten.map((a) => [a, zeiten[a] as Zeit])), ...(arten.includes("travel") ? { zuhause } : {}) });
      await onSaved();
      onClose();
    } catch (e) {
      setError(errorText(e, NO_NET));
      setBusy(false);
    }
  };

  const kalender = (art: Art) => {
    const wahl = zeiten[art];
    return (
      <>
        <h2>{art === "vacation" ? "Wann hast du Urlaub?" : "Wann bist du verreist?"}</h2>
        <Kalender wahl={wahl} onTipp={(tag) => setZeiten({ ...zeiten, [art]: getippt(wahl, tag) })} />
        <p className="az-tage" role="status">
          {!wahl ? "Tippe auf den ersten Tag" : wahl.bis ? zeitText(wahl as Zeit) : "Tippe auf den letzten Tag"}
        </p>
        <button type="button" className="tb-knopf az-unten" disabled={!wahl?.bis} onClick={weiter}>
          Weiter
        </button>
      </>
    );
  };

  return (
    <Sheet label="Urlaub oder Reise planen" className="tb-sheet az-sheet" onClose={onClose}>
      <div className="az-sonne" aria-hidden="true" />
      <div className="az-kopf">
        {nr > 0 && (
          <button type="button" aria-label="Zurück" disabled={busy} onClick={zurueck}>
            <i className="bi bi-chevron-left" />
          </button>
        )}
        <div className="tb-schritte" aria-hidden="true">
          {(arten.length ? folge : schritte(["travel"], 1)).map((s, i) => (
            <i key={s} className={i === nr ? "jetzt" : i < nr ? "on" : ""} />
          ))}
        </div>
      </div>
      <div className="az-seite" key={`${schritt}-${karte}`}>
        {schritt === "art" && (
          <>
            <h2>Was hast du vor?</h2>
            <div className="az-arten">
              {AUSWAHL.map((a) => (
                <button
                  key={a.name}
                  type="button"
                  className={a.arten.join() === arten.join() ? "on" : ""}
                  onClick={() => {
                    setArten(a.arten);
                    setNr(1);
                  }}
                >
                  <i className={`bi ${a.icon}`} />
                  <span>
                    <b>{a.name}</b>
                    <small>{a.text}</small>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        {schritt === "vacation" && kalender("vacation")}
        {schritt === "travel" && kalender("travel")}
        {schritt === "zuhause" && (
          <>
            <h2>Geht das nur zu Hause?</h2>
            <div className="az-stapel">
              {fragen.length - karte > 1 && <div />}
              {fragen.length - karte > 2 && <div />}
              <div className="vorn">
                <i className="bi bi-house" />
                <b>{frage.name}</b>
                <span className="mono muted">
                  {karte + 1} von {fragen.length}
                </span>
              </div>
            </div>
            <div className="az-ja">
              <button type="button" className={bleibt(frage) ? "" : "on"} aria-pressed={!bleibt(frage)} onClick={() => antworten(false)}>
                <i className="bi bi-globe2" />
                Nein, kommt mit
              </button>
              <button type="button" className={bleibt(frage) ? "on" : ""} aria-pressed={bleibt(frage)} onClick={() => antworten(true)}>
                <i className="bi bi-house-fill" />
                Ja, pausieren
              </button>
            </div>
            <button type="button" className="az-rest" onClick={weiter}>
              Rest so lassen
            </button>
          </>
        )}
        {schritt === "fertig" && (
          <>
            <h2>Alles bereit</h2>
            <div className="az-fazit">
              {arten.map((a) => (
                <div key={a}>
                  <i className={`bi ${ART_ICON[a]}`} />
                  <span>
                    <b>{ART_NAME[a]}</b>
                    <small>{zeitText(zeiten[a] as Zeit)}</small>
                    <small>{a === "vacation" ? "Arbeit pausiert" : pausiert.length ? `Pausiert: ${pausiert.map((t) => t.name).join(", ")}` : "Nichts von zu Hause pausiert"}</small>
                    {a === "travel" && profile?.plantaConnected && <small>Pflanzen aus Planta pausieren auch</small>}
                  </span>
                </div>
              ))}
              <div>
                <i className="bi bi-globe2" />
                <span>
                  <b>Alles andere kommt weiter</b>
                  <small>auch, was du unterwegs anlegst</small>
                </span>
              </div>
            </div>
            {error && (
              <p className="gm-error" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="tb-knopf az-unten" disabled={busy} onClick={() => void speichern()}>
              Speichern
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** Karte in den Einstellungen: was ansteht oder läuft, und der Knopf zum Wizard. */
export function Auszeit({ api, store }: { api: TodoApi; store: TodoStore }) {
  const { profile } = useSyncExternalStore(store.subscribe, store.getState);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const versuche = async (tun: () => Promise<void>, text: string) => {
    setBusy(true);
    setError(null);
    try {
      await tun();
    } catch (e) {
      setError(errorText(e, text));
    }
    setBusy(false);
  };
  const oeffnen = () => versuche(async () => setTasks((await Promise.all([api.all("privat"), api.long("privat")])).flat()), "Der Wizard konnte nicht geladen werden.");
  const beenden = (art: Art, z: Zeit) => {
    const frage = laeuft(z) ? `${ART_NAME[art]} beenden? Pausiertes rückt um die freien Tage nach hinten und kommt ab morgen wieder.` : `${ART_NAME[art]} absagen?`;
    if (!window.confirm(frage)) return;
    void versuche(async () => {
      await api.setAuszeit({ [art]: null });
      await store.load();
    }, NO_NET);
  };

  return (
    <div className="panel az-start">
      <div className="demand-head">
        <i className="bi bi-suitcase2" />
        <span>Urlaub und Reisen</span>
      </div>
      <p className="muted small">Urlaub pausiert die Arbeit, eine Reise alles, was nur zu Hause geht. Danach rückt Pausiertes um die freien Tage nach hinten, Deadlines und Monatsregeln bleiben.</p>
      {ARTEN.map((art) => {
        const z = auszeitVon(profile, art);
        return (
          z && (
            <div key={art} className="az-eintrag">
              <i className={`bi ${ART_ICON[art]}`} />
              <span>
                <b>{ART_NAME[art]}</b>
                <small>{zeitText(z)}</small>
              </span>
              <button type="button" className="btn" disabled={busy} onClick={() => beenden(art, z)}>
                {laeuft(z) ? "Beenden" : "Absagen"}
              </button>
            </div>
          )
        );
      })}
      {error && (
        <p className="gm-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="tb-knopf" disabled={busy} onClick={() => void oeffnen()}>
        Urlaub oder Reise planen
      </button>
      {tasks && <AuszeitWizard profile={profile} tasks={tasks} api={api} onSaved={() => store.load()} onClose={() => setTasks(null)} />}
    </div>
  );
}
