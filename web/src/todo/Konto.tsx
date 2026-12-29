import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { Feldzeile, Gruppe, Schalter, Schritte, Seite, useSofort, useUnterseite, Zeile } from "../Einstellungsliste";
import { Anmeldung, AnmeldungGruppe } from "../Sicherheit";
import { errorText, type TodoApi } from "./api";
import { Auszeit } from "./Auszeit";
import { ART_NAME, auszeitVon, zeitText } from "./auszeit";
import { darf } from "../rechte";
import { currentSubscription, pushStatusText, pushSupported, testText, urlB64ToUint8Array, type PushState } from "./push";
import { backlog, demand, formatMinutes, limits, plantaText, redistributeText, ZEITEN, type Limits } from "./konto";
import type { TodoStore } from "./store";
import type { PushEinstellungen, Task } from "./types";
import { orteSuchen, type Ort } from "./wetter";

const BASIS = "#/todo/konto";
const FEHLER = "Nicht gespeichert, bitte noch einmal versuchen.";

type Profil = Limits & { abendAb: string; ort: Ort | null };

/** Mitteilungen auf diesem Gerät: aktivieren, testen, ausschalten. */
function PushDevice({ api }: { api: TodoApi }) {
  const [state, setState] = useState<PushState | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async (text?: string) => {
    if (!pushSupported()) setState("unsupported");
    else if (Notification.permission === "denied") setState("denied");
    else setState((await currentSubscription().catch(() => null)) ? "on" : "off");
    setMessage(text ?? null);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const enable = async () => {
    try {
      // Muss als Erstes im Klick passieren, sonst blockiert iOS die Abfrage
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        await refresh("Ohne Erlaubnis keine Benachrichtigung.");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const { publicKey } = await api.pushKey();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
      await api.subscribePush(sub.toJSON());
      await refresh("Aktiv. Mit „Test senden“ kannst du es gleich ausprobieren.");
    } catch {
      await refresh("Aktivieren hat nicht geklappt.");
    }
  };

  const disable = async () => {
    const sub = await currentSubscription().catch(() => null);
    if (sub) {
      api.unsubscribePush(sub.endpoint).catch(() => undefined);
      await sub.unsubscribe().catch(() => false);
    }
    await refresh("Auf diesem Gerät aus.");
  };

  const test = () => {
    api
      .testPush()
      .then((r) => refresh(testText(r.sent)))
      .catch(() => refresh("Test fehlgeschlagen."));
  };

  if (!state) return null;
  return (
    <Gruppe titel="Dieses Gerät">
      <div className="es-inhalt">
        <p role="status">{message ?? pushStatusText(state)}</p>
        <div className="actions">
          {state === "off" && (
            <button type="button" className="btn primary" onClick={() => void enable()}>
              Aktivieren
            </button>
          )}
          {state === "on" && (
            <>
              <button type="button" className="btn" onClick={test}>
                Test senden
              </button>
              <button type="button" className="btn" onClick={() => void disable()}>
                Deaktivieren
              </button>
            </>
          )}
        </div>
      </div>
    </Gruppe>
  );
}

/** Mitteilungen des Bereichs, in dessen Einstellungen man ist. Gilt für alle eigenen Geräte. */
function PushBereich({ api, bereich, children }: { api: TodoApi; bereich: "todo" | "einkauf" | "freizeit"; children?: (wert: PushEinstellungen, setzen: (patch: Partial<PushEinstellungen>) => void) => ReactNode }) {
  const [fehler, setFehler] = useState<string | null>(null);
  const { wert, ladefehler, aendern } = useSofort<PushEinstellungen>(
    () => api.pushSettings(),
    (w) => api.putPushSettings(w),
  );
  if (!wert) return ladefehler ? <p className="es-fehler">Die Mitteilungen konnten nicht geladen werden.</p> : null;
  const setzen = (patch: Partial<PushEinstellungen>) => {
    setFehler(null);
    aendern(patch).catch((e: unknown) => setFehler(errorText(e, FEHLER)));
  };
  const text = {
    todo: "Morgens Wichtiges, abends was offen ist",
    einkauf: `Wenn ${wert.name || "jemand"} Essen plant oder kocht`,
    freizeit: "Dates, Retro, Events, Gutscheine, Kino & TV",
  }[bereich];
  return (
    <Gruppe titel={bereich === "todo" ? undefined : "Mitteilungen"} hinweis={fehler && <span role="alert">{fehler}</span>}>
      <Schalter icon="bi-bell" titel="Mitteilungen" text={text} an={wert[bereich]} onChange={(an) => setzen({ [bereich]: an })} />
      {children?.(wert, setzen)}
    </Gruppe>
  );
}

function Uhrzeit({ titel, wert, onChange }: { titel: string; wert: string; onChange: (zeit: string) => void }) {
  return (
    <label className="es-zeile">
      <span className="es-text">
        <b>{titel}</b>
      </span>
      <select value={wert} onChange={(e) => onChange(e.target.value)}>
        {ZEITEN.map((z) => (
          <option key={z}>{z}</option>
        ))}
      </select>
    </label>
  );
}

/** Abstand zwischen zwei Retros. Gilt für beide. */
function RetroAbstand({ api }: { api: TodoApi }) {
  const [fehler, setFehler] = useState<string | null>(null);
  const { wert, aendern } = useSofort<{ wochen: number }>(
    () => api.retro(),
    (w) => api.retroWochen(w.wochen),
  );
  if (!wert) return null;
  return (
    <Gruppe titel="Retro Romantico" hinweis={fehler ? <span role="alert">{fehler}</span> : "Gerechnet ab eurem letzten Gespräch, gilt für euch beide."}>
      <Schritte
        titel="Nächste Retro nach"
        einheit={wert.wochen === 1 ? "Woche" : "Wochen"}
        wert={wert.wochen}
        min={1}
        max={12}
        weite={1}
        onChange={(wochen) => {
          setFehler(null);
          aendern({ wochen }).catch((e: unknown) => setFehler(errorText(e, FEHLER)));
        }}
      />
    </Gruppe>
  );
}

/** Schalter für beide Tagebücher. Aus blendet To-dos und Menüpunkt aus, Einträge und Plan bleiben. */
function Tagebuecher({ api, store }: { api: TodoApi; store: TodoStore }) {
  const { tagebuch, bauch } = useSyncExternalStore(store.subscribe, store.getState);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!tagebuch || !bauch) return null;
  const schalten = async (tun: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await tun();
    } catch (e) {
      setMsg(errorText(e, "Speichern fehlgeschlagen."));
    }
    setBusy(false);
  };
  return (
    <Gruppe titel="Tagebücher" hinweis={msg ? <span role="alert">{msg}</span> : "Aus heißt: kein To-do, kein Menüpunkt, keine Mitteilung. Einträge bleiben."}>
      <Schalter icon="bi-journal-text" titel="Tagebuch" disabled={busy} an={!tagebuch.aus} onChange={() => void schalten(async () => store.setTagebuch(await api.tagebuchAus(!tagebuch.aus)))} />
      <Schalter icon="bi-journal-check" titel="Bauchtagebuch" disabled={busy} an={!bauch.aus} onChange={() => void schalten(async () => store.setBauch(await api.changeBauch({ aus: !bauch.aus })))} />
    </Gruppe>
  );
}

/** Ort für das Wetter: tippen, Treffer wählen. Gespeichert wird erst ein gewählter Treffer oder das geleerte Feld. */
function OrtFeld({ start, onChange }: { start: Ort | null; onChange: (ort: Ort | null) => void }) {
  /** undefined, solange zum Text kein Treffer gewählt ist */
  const [ort, setOrt] = useState<Ort | null | undefined>(start);
  const [text, setText] = useState(start?.name ?? "");
  const [treffer, setTreffer] = useState<Ort[] | null>(null);
  const [fehler, setFehler] = useState(false);
  const suche = ort === undefined ? text.trim() : "";

  useEffect(() => {
    setTreffer(null);
    setFehler(false);
    if (suche.length < 2) return;
    let aktuell = true;
    const timer = setTimeout(() => {
      orteSuchen(suche).then(
        (t) => aktuell && setTreffer(t),
        () => aktuell && setFehler(true),
      );
    }, 300);
    return () => {
      aktuell = false;
      clearTimeout(timer);
    };
  }, [suche]);

  return (
    <>
      <label className="field">
        <span>Ort</span>
        <input
          type="search"
          autoComplete="off"
          placeholder="Ort suchen"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const leer = !e.target.value.trim();
            setOrt(leer ? null : undefined);
            if (leer) onChange(null);
          }}
        />
      </label>
      <div className="ort-treffer" role="status">
        {treffer?.map((o) => (
          <button
            key={`${o.lat},${o.lon}`}
            type="button"
            onClick={() => {
              setText(o.name);
              setOrt(o);
              onChange(o);
            }}
          >
            {o.name}
          </button>
        ))}
        {treffer?.length === 0 && <p className="muted small">Kein Ort gefunden.</p>}
        {fehler && <p className="muted small">Die Ortssuche ist gerade nicht erreichbar.</p>}
      </div>
    </>
  );
}

/** Zeit pro Tag mit dem Bedarf der wiederkehrenden Aufgaben. */
function ZeitSeite({ api, profil, budget, onChange, fehler }: { api: TodoApi; profil: Profil; budget: number | null; onChange: (patch: Partial<Limits>) => void; fehler: string | null }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const loadDemand = () => {
    api
      .all("privat")
      .then(setTasks)
      .catch(() => undefined);
  };
  useEffect(loadDemand, [api]);

  const daily = profil.dailyLimit;
  const need = demand(tasks, daily);
  const late = backlog(tasks);
  const redistribute = () => {
    if (!window.confirm("Überfällige Aufgaben auf die nächsten Tage verteilen?")) return;
    api
      .redistribute()
      .then((r) => {
        setMsg(redistributeText(r));
        loadDemand();
      })
      .catch(() => setMsg("Verteilen hat nicht geklappt."));
  };

  return (
    <Seite titel="Zeit pro Tag" zurueck={BASIS} fehler={fehler}>
      <Gruppe hinweis={`So viele Minuten private To-dos landen jeden Tag in „Heute“. Bleibt etwas liegen, darf es am nächsten Tag mehr sein, höchstens bis zum zweiten Wert. Heute sind es ${budget ?? "–"} min.`}>
        <Schritte titel="Pro Tag" einheit="min" wert={daily} min={1} max={240} onChange={(dailyLimit) => onChange({ dailyLimit })} />
        <Schritte titel="Höchstens" text="mit Übertrag" einheit="min" wert={profil.maxLimit} min={1} max={240} onChange={(maxLimit) => onChange({ maxLimit })} />
      </Gruppe>
      {need.items.length > 0 && (
        <Gruppe titel="Reicht das?" hinweis="Gerechnet wird Dauer geteilt durch Rhythmus, für alles Wiederkehrende in Privat.">
          <div className="es-inhalt">
            <div className="es-kopf">
              <span>Wiederkehrendes braucht</span>
              <span className="mono">{formatMinutes(need.total)} min</span>
            </div>
            <div className="es-balken">
              <i style={{ width: `${Math.min(100, (need.total / daily) * 100)}%` }} />
            </div>
            <p>{need.over ? `Zu wenig, der Rückstand wächst. Limit auf ${need.needed} erhöhen oder Rhythmen strecken.` : `Passt. ${formatMinutes(daily - need.total)} min am Tag bleiben frei.`}</p>
            {need.over && need.needed <= 240 && (
              <div className="actions">
                <button type="button" className="btn" onClick={() => onChange({ dailyLimit: need.needed })}>
                  Limit auf {need.needed} setzen
                </button>
              </div>
            )}
          </div>
          <div className="es-inhalt">
            {need.items.map((x) => (
              <div key={x.task.id} className="demand-row">
                <span className="name">{x.task.name}</span>
                <span className="mono muted">
                  {x.task.duration}m / {x.task.rhythm}
                </span>
                <span className="mono">{formatMinutes(x.perDay)}</span>
              </div>
            ))}
          </div>
        </Gruppe>
      )}
      {(late.count > 0 || msg) && (
        <Gruppe titel="Überfällig" hinweis={msg ? <span role="status">{msg}</span> : "Legt sie gleichmäßig auf die nächsten Tage, so viel wie neben dem Bedarf ins Limit passt."}>
          <Feldzeile icon="bi-calendar-week" titel={`${late.count} ${late.count === 1 ? "Aufgabe" : "Aufgaben"}`} text={`zusammen ${late.minutes} min`}>
            {late.count > 0 && (
              <button type="button" className="btn" onClick={redistribute}>
                Neu verteilen
              </button>
            )}
          </Feldzeile>
        </Gruppe>
      )}
    </Seite>
  );
}

function PlantaSeite({ api, planta, setPlanta }: { api: TodoApi; planta: boolean; setPlanta: (an: boolean) => void }) {
  const [plantaMsg, setPlantaMsg] = useState("");
  const [code, setCode] = useState("");
  const plantaCall = (action: "connect" | "sync" | "disconnect") => {
    if (action === "connect" && !code.trim()) return;
    if (action === "disconnect" && !window.confirm("Planta trennen? Bestehende Pflanzenaufgaben bleiben, es kommen nur keine neuen mehr.")) return;
    setPlantaMsg("…");
    api
      .planta(action, code.trim())
      .then((r) => {
        if (action === "disconnect") {
          setPlanta(false);
          setPlantaMsg("Getrennt.");
          return;
        }
        setCode("");
        setPlanta(true);
        setPlantaMsg(plantaText(r));
      })
      .catch((e: unknown) => setPlantaMsg(errorText(e, "Das hat nicht geklappt.")));
  };

  return (
    <Seite titel="Planta" zurueck={BASIS}>
      <Gruppe>
        <div className="es-inhalt">
          <p>
            Was in Planta zu gießen oder zu düngen ist, steht jeden Morgen als ASAP-Aufgabe ohne Dauer auf heute, eine pro Pflanze mit Raum. Abhaken hakt
            auch in Planta ab. Braucht Planta Premium.
          </p>
          {!planta && (
            <>
              <p>
                Code auf <span className="mono">getplanta.com/apps/manage</span> erzeugen und hier einfügen:
              </p>
              <div className="keybox">
                <input type="text" aria-label="Planta-Verbindungscode" className="mono" placeholder="Code" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
                <button type="button" className="btn primary" onClick={() => plantaCall("connect")}>
                  Verbinden
                </button>
              </div>
            </>
          )}
          {planta && (
            <div className="actions">
              <button type="button" className="btn" onClick={() => plantaCall("sync")}>
                Jetzt abgleichen
              </button>
              <button type="button" className="btn" onClick={() => plantaCall("disconnect")}>
                Trennen
              </button>
            </div>
          )}
          {plantaMsg && <p role="status">{plantaMsg}</p>}
        </div>
      </Gruppe>
    </Seite>
  );
}

function SiriSeite({ api }: { api: TodoApi }) {
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState("Kopieren");
  const createKey = () => {
    if (!window.confirm("Neuen Schlüssel erzeugen? Ein bestehender Kurzbefehl funktioniert dann erst wieder mit dem neuen Schlüssel.")) return;
    api
      .quickKey()
      .then((r) => setKey(r.key))
      .catch(() => window.alert("Schlüssel konnte nicht erzeugt werden."));
  };

  return (
    <Seite titel="Siri" zurueck={BASIS}>
      <Gruppe>
        <div className="es-inhalt">
          <p>
            „Hey Siri, Quarto“, dann sagen:
            <br />
            <span className="mono">Was steht heute an?</span> liest die offenen Aufgaben vor
            <br />
            <span className="mono">Küche erledigt</span> hakt ab
            <br />
            <span className="mono">Einkaufen</span> holt den Evergreen auf heute
            <br />
            <span className="mono">Steuer bis Freitag</span> landet unter Einmalig, mit <span className="mono">Arbeit …</span> als Arbeit
          </p>
          <button type="button" className="btn" onClick={createKey}>
            Schlüssel erzeugen
          </button>
          {key && (
            <div className="quick-key">
              <p className="small">Schlüssel, nur jetzt sichtbar. Ein neuer macht den alten ungültig.</p>
              <div className="keybox">
                <span className="mono key">{key}</span>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(key)
                      .then(() => setCopied("Kopiert"))
                      .catch(() => setCopied("Bitte von Hand kopieren"))
                  }
                >
                  {copied}
                </button>
              </div>
              <ol className="small steps">
                <li>
                  Kurzbefehle-App, neuer Kurzbefehl mit dem Namen <b>Quarto</b>
                </li>
                <li>
                  Aktion <b>Nach Eingabe fragen</b>, Text, Frage „Was soll rein?“
                </li>
                <li>
                  Aktion <b>Inhalte von URL abrufen</b> mit der URL <span className="mono">{`${window.location.origin}/api/todo/quick`}</span>, Methode <b>POST</b>,
                  Header <span className="mono">X-Quarto-Key</span> mit dem Schlüssel, Anfragetext <b>JSON</b> mit dem Feld <span className="mono">text</span> ={" "}
                  <b>Bereitgestellte Eingabe</b>
                </li>
                <li>
                  Aktion <b>Ergebnis anzeigen</b> mit <b>Inhalte von URL</b>, dann sagt Siri, was angelegt wurde
                </li>
              </ol>
            </div>
          )}
          <p className="siri-einkauf">
            <b>Einkaufsliste per Siri:</b> „Hey Siri, Einkauf“, dann zum Beispiel <span className="mono">Milch, 2 Liter Hafermilch und Brot</span>{" "}
            oder <span className="mono">Was steht auf der Liste?</span>. Artikel aus Haushalt und Lebensmittel werden dort abgehakt. Dafür den Kurzbefehl{" "}
            <b>Quarto</b> duplizieren, <b>Einkauf</b> nennen und nur die URL ändern auf{" "}
            <span className="mono url">{`${window.location.origin}/api/einkauf/quick`}</span>. Der Schlüssel bleibt derselbe.
          </p>
        </div>
      </Gruppe>
    </Seite>
  );
}

/** Einstellungen von To-Do: Liste mit Zeit, Abend, Wetter, Urlaub, Tagebüchern, Mitteilungen, Planta, Siri und Anmeldung. */
export function Konto({ api, store }: { api: TodoApi; store: TodoStore }) {
  const seite = useUnterseite();
  const { profile } = useSyncExternalStore(store.subscribe, store.getState);
  const [budget, setBudget] = useState<number | null>(null);
  const [planta, setPlanta] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const { wert, ladefehler, aendern } = useSofort<Profil>(
    async () => {
      const p = await api.profile();
      setBudget(p.budgetToday ?? null);
      setPlanta(!!p.plantaConnected);
      return { dailyLimit: p.dailyLimit ?? 15, maxLimit: p.maxLimit ?? 30, abendAb: p.abendAb ?? "18:00", ort: p.ort ?? null };
    },
    async (profil) => {
      setBudget((await api.putProfile(profil)).budgetToday ?? null);
      void store.load();
    },
  );
  const speichern = (patch: Partial<Profil>) => {
    setFehler(null);
    aendern(patch).catch((e: unknown) => setFehler(errorText(e, FEHLER)));
  };

  if (seite === "anmeldung") return <Anmeldung config={api.config} zurueck={BASIS} />;
  if (seite === "siri") return <SiriSeite api={api} />;
  if (seite === "urlaub")
    return (
      <Seite titel="Urlaub, Reisen" zurueck={BASIS}>
        <Gruppe>
          <Auszeit api={api} store={store} />
        </Gruppe>
      </Seite>
    );
  if (!wert)
    return (
      <Seite fehler={ladefehler ? "Die Einstellungen konnten nicht geladen werden." : null}>
        {!ladefehler && <div className="empty">Wird geladen …</div>}
        <AnmeldungGruppe basis={BASIS} />
      </Seite>
    );
  if (seite === "zeit") return <ZeitSeite api={api} profil={wert} budget={budget} fehler={fehler} onChange={(patch) => speichern(limits(wert, patch))} />;
  if (seite === "mitteilungen")
    return (
      <Seite titel="Mitteilungen" zurueck={BASIS} fehler={fehler}>
        <PushBereich api={api} bereich="todo">
          {(push, setzen) => (
            <>
              <Uhrzeit titel="Morgens" wert={push.morgens} onChange={(morgens) => setzen({ morgens })} />
              <Uhrzeit titel="Abends" wert={wert.abendAb} onChange={(abendAb) => speichern({ abendAb })} />
            </>
          )}
        </PushBereich>
        <PushDevice api={api} />
      </Seite>
    );
  if (seite === "planta") return <PlantaSeite api={api} planta={planta} setPlanta={setPlanta} />;
  if (seite === "abend")
    return (
      <Seite titel="Abend" zurueck={BASIS} fehler={fehler}>
        <Gruppe hinweis="Vorher stehen Abend-To-dos eingeklappt unter „Abends“ und zählen nicht am App-Icon. Um diese Uhrzeit kommt eine Mitteilung.">
          <Uhrzeit titel="Abend-To-dos ab" wert={wert.abendAb} onChange={(abendAb) => speichern({ abendAb })} />
        </Gruppe>
      </Seite>
    );
  if (seite === "wetter")
    return (
      <Seite titel="Wetter" zurueck={BASIS} fehler={fehler}>
        <Gruppe
          hinweis={
            <>
              Das Wetter steht abends in „Morgen planen“. Ohne Ort erscheint keins. Daten:{" "}
              <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                Open-Meteo
              </a>
            </>
          }
        >
          <div className="es-inhalt">
            <OrtFeld start={wert.ort} onChange={(ort) => speichern({ ort })} />
          </div>
        </Gruppe>
      </Seite>
    );

  const auszeiten = (["vacation", "travel"] as const).flatMap((art) => {
    const z = auszeitVon(profile, art);
    return z ? `${ART_NAME[art]} ${zeitText(z)}` : [];
  });
  return (
    <Seite>
      <Gruppe titel="Mein Tag">
        <Zeile icon="bi-hourglass-split" titel="Zeit pro Tag" text={`${wert.dailyLimit} min, höchstens ${wert.maxLimit}`} href={`${BASIS}/zeit`} />
        <Zeile icon="bi-moon-stars" titel="Abend" text={`ab ${wert.abendAb} Uhr`} href={`${BASIS}/abend`} />
        <Zeile icon="bi-cloud-sun" titel="Wetter" text={wert.ort?.name ?? "Kein Ort"} href={`${BASIS}/wetter`} />
        <Zeile icon="bi-suitcase2" titel="Urlaub und Reisen" text={auszeiten.join(", ") || "Nichts geplant"} href={`${BASIS}/urlaub`} />
      </Gruppe>
      <Tagebuecher api={api} store={store} />
      <Gruppe titel="Erinnern und verbinden">
        <Zeile icon="bi-bell" titel="Mitteilungen" text="Morgens und abends" href={`${BASIS}/mitteilungen`} />
        <Zeile icon="bi-flower1" titel="Planta" text={planta ? "Verbunden" : "Nicht verbunden"} href={`${BASIS}/planta`} />
        <Zeile icon="bi-mic" titel="Siri" text="„Hey Siri, Quarto“" href={`${BASIS}/siri`} />
      </Gruppe>
      <AnmeldungGruppe basis={BASIS} />
    </Seite>
  );
}

/** Einstellungen in Einkauf und Freizeit, auch für Konten mit Rolle: Mitteilungen und Anmeldung. */
export function KontoEinfach({ api, basis, bereich }: { api: TodoApi; basis: string; bereich: "einkauf" | "freizeit" }) {
  const seite = useUnterseite();
  if (seite === "anmeldung") return <Anmeldung config={api.config} zurueck={basis} />;
  return (
    <Seite>
      {bereich === "freizeit" && darf("retro") && <RetroAbstand api={api} />}
      <PushBereich api={api} bereich={bereich} />
      <PushDevice api={api} />
      <AnmeldungGruppe basis={basis} />
    </Seite>
  );
}
