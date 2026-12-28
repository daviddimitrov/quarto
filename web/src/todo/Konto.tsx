import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";

import { logout } from "../auth";
import { Sicherheit } from "../Sicherheit";
import { errorText, type TodoApi } from "./api";
import { currentSubscription, pushStatusText, pushSupported, rememberDevice, testText, urlB64ToUint8Array, type PushState } from "./push";
import { backlog, cleanNotification, demand, formatMinutes, NOTIF_DAYS, NOTIF_KINDS, plantaText, redistributeText } from "./konto";
import type { TodoStore } from "./store";
import type { Notification as NotifTime, Task } from "./types";
import { orteSuchen, type Ort } from "./wetter";

type Msg = { text: string; ok: boolean } | null;

function Message({ msg }: { msg: Msg }) {
  return <p className={`small konto-msg${msg ? (msg.ok ? " ok" : " error") : ""}`}>{msg?.text ?? ""}</p>;
}

function Info({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="info-btn" aria-label="Hilfe" onClick={() => setOpen(!open)}>
        <i className="bi bi-info-circle" />
      </button>
      {open && (
        <button type="button" className="pop-inline konto-pop" onClick={() => setOpen(false)}>
          {children}
        </button>
      )}
    </>
  );
}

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
      await rememberDevice(sub.endpoint);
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
    await rememberDevice(null);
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
    <>
      <p className="muted small">Auf diesem Gerät:</p>
      <p className="small push-status">{message ?? pushStatusText(state)}</p>
      <div className="actions start">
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
    </>
  );
}

/** Schalter für die Sammelnachricht über Essen, Filme und Dates des anderen. Gilt für alle eigenen Geräte. */
function PartnerSwitch({ api }: { api: TodoApi }) {
  const [partner, setPartner] = useState<{ on: boolean; name: string } | null>(null);
  useEffect(() => {
    api
      .partnerPush()
      .then(setPartner)
      .catch(() => undefined);
  }, [api]);

  if (!partner?.name) return null;
  const toggle = (on: boolean) => {
    setPartner({ ...partner, on });
    api.setPartnerPush(on).catch(() => setPartner({ ...partner, on: !on }));
  };
  return (
    <label className="switch-row">
      <b>Aktionen von {partner.name}</b>
      <span className="muted small">Essen, Filme und Dates, gesammelt alle 30 Minuten</span>
      <input type="checkbox" role="switch" className="switch" checked={partner.on} onChange={(e) => toggle(e.target.checked)} />
    </label>
  );
}

/** Schalter für beide Tagebücher. Aus blendet To-dos und Menüpunkt aus, Einträge und Plan bleiben. */
function Tagebuecher({ api, store }: { api: TodoApi; store: TodoStore }) {
  const { tagebuch, bauch } = useSyncExternalStore(store.subscribe, store.getState);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  if (!tagebuch || !bauch) return null;
  const schalten = async (tun: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await tun();
    } catch (e) {
      setMsg({ text: errorText(e, "Speichern fehlgeschlagen."), ok: false });
    }
    setBusy(false);
  };
  return (
    <div className="panel">
      <div className="demand-head">
        <i className="bi bi-journals" />
        <span>Tagebücher</span>
      </div>
      <p className="muted small">Aus heißt: kein To-do in Heute, kein Menüpunkt, keine Mitteilung. Einträge und Plan bleiben gespeichert.</p>
      <label className="switch-row">
        <b>Tagebuch</b>
        <input type="checkbox" role="switch" className="switch" disabled={busy} checked={!tagebuch.aus} onChange={() => void schalten(async () => store.setTagebuch(await api.tagebuchAus(!tagebuch.aus)))} />
      </label>
      <label className="switch-row">
        <b>Bauchtagebuch</b>
        <input type="checkbox" role="switch" className="switch" disabled={busy} checked={!bauch.aus} onChange={() => void schalten(async () => store.setBauch(await api.changeBauch({ aus: !bauch.aus })))} />
      </label>
      {msg && <Message msg={msg} />}
    </div>
  );
}

/** Ort für das Wetter: tippen, Treffer wählen. `ort` ist undefined, solange zum Text kein Treffer gewählt ist. */
function OrtFeld({ ort, onChange }: { ort: Ort | null | undefined; onChange: (ort: Ort | null | undefined) => void }) {
  const [text, setText] = useState(ort?.name ?? "");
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
        <span>Ort für das Wetter</span>
        <input
          type="search"
          autoComplete="off"
          placeholder="Ort suchen"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(e.target.value.trim() ? undefined : null);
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
              onChange(o);
            }}
          >
            {o.name}
          </button>
        ))}
        {treffer?.length === 0 && <p className="muted small">Kein Ort gefunden.</p>}
        {fehler && <p className="muted small">Die Ortssuche ist gerade nicht erreichbar.</p>}
      </div>
      <p className="muted small">
        Das Wetter steht abends in „Morgen planen“. Ohne Ort erscheint keins. Daten:{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>
      </p>
    </>
  );
}

/** Konto: Zeitlimits, Urlaub, Bedarf, Tagebücher, Benachrichtigungen, Planta, Siri-Kurzbefehl, Sicherheit, Logout. */
export function Konto({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [form, setForm] = useState({ dailyLimit: "", maxLimit: "", vacationFrom: "", vacationTo: "", abendAb: "18:00" });
  const [ort, setOrt] = useState<Ort | null | undefined>(null);
  const [geladen, setGeladen] = useState(false);
  const [budget, setBudget] = useState<number | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [notifs, setNotifs] = useState<NotifTime[] | null>(null);
  const [notifMsg, setNotifMsg] = useState<Msg>(null);
  const [planta, setPlanta] = useState<boolean | null>(null);
  const [plantaMsg, setPlantaMsg] = useState("");
  const [code, setCode] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState("Kopieren");

  const loadDemand = () => {
    api
      .all("privat")
      .then(setTasks)
      .catch(() => undefined);
  };

  useEffect(() => {
    api
      .profile()
      .then((p) => {
        setForm({
          dailyLimit: String(p.dailyLimit ?? ""),
          maxLimit: String(p.maxLimit ?? ""),
          vacationFrom: p.vacationFrom ?? "",
          vacationTo: p.vacationTo ?? "",
          abendAb: p.abendAb ?? "18:00",
        });
        setOrt(p.ort ?? null);
        setGeladen(true);
        setBudget(p.budgetToday ?? null);
        setNotifs((p.notifications ?? []).map(cleanNotification));
        setPlanta(!!p.plantaConnected);
      })
      .catch(() => setMsg({ text: "Konto konnte nicht geladen werden.", ok: false }));
    loadDemand();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const save = (override?: Partial<typeof form>) => {
    if (ort === undefined) {
      setMsg({ text: "Bitte einen Ort aus der Liste wählen oder das Feld leeren.", ok: false });
      return;
    }
    const f = { ...form, ...override };
    api
      .putProfile({
        dailyLimit: Number.parseInt(f.dailyLimit, 10),
        maxLimit: Number.parseInt(f.maxLimit, 10),
        vacationFrom: f.vacationFrom || null,
        vacationTo: f.vacationTo || null,
        abendAb: f.abendAb,
        // Vor dem Laden nichts mitschicken, sonst wäre der gespeicherte Ort weg
        ...(geladen ? { ort } : {}),
      })
      .then((p) => {
        setBudget(p.budgetToday ?? null);
        setMsg({ text: "Gespeichert.", ok: true });
        loadDemand();
        void store.load();
      })
      .catch((e: unknown) => setMsg({ text: errorText(e, "Speichern fehlgeschlagen."), ok: false }));
  };

  const daily = Number.parseInt(form.dailyLimit, 10) || 0;
  const need = demand(tasks, daily);
  const late = backlog(tasks);
  const field = (k: keyof typeof form) => ({ value: form[k], onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }) });

  const applyLimit = () => {
    const value = Math.min(240, need.needed);
    const max = Math.max(Number.parseInt(form.maxLimit, 10) || 0, value);
    setForm({ ...form, dailyLimit: String(value), maxLimit: String(max) });
    save({ dailyLimit: String(value), maxLimit: String(max) });
  };

  const redistribute = () => {
    if (!window.confirm("Überfällige Aufgaben auf die nächsten Tage verteilen?")) return;
    api
      .redistribute()
      .then((r) => {
        setMsg({ text: redistributeText(r), ok: true });
        loadDemand();
      })
      .catch(() => setMsg({ text: "Verteilen hat nicht geklappt.", ok: false }));
  };

  const saveNotifs = () => {
    api
      .putNotifications((notifs ?? []).map(cleanNotification))
      .then((r) => {
        setNotifs(r.notifications.map(cleanNotification));
        setNotifMsg({ text: "Gespeichert.", ok: true });
      })
      .catch((e: unknown) => setNotifMsg({ text: errorText(e, "Speichern fehlgeschlagen."), ok: false }));
  };
  const setNotif = (i: number, change: Partial<NotifTime>) => setNotifs((list) => (list ?? []).map((n, j) => (j === i ? { ...n, ...change } : n)));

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

  const createKey = () => {
    if (!window.confirm("Neuen Schlüssel erzeugen? Ein bestehender Kurzbefehl funktioniert dann erst wieder mit dem neuen Schlüssel.")) return;
    api
      .quickKey()
      .then((r) => setKey(r.key))
      .catch(() => window.alert("Schlüssel konnte nicht erzeugt werden."));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
  };

  return (
    <section className="konto">
      <form onSubmit={submit}>
        <label className="field">
          <span>Tägliches Zeitlimit</span>
          <div className="with-unit">
            <input type="number" min="1" max="240" inputMode="numeric" {...field("dailyLimit")} />
            <span className="mono muted">min</span>
          </div>
        </label>
        <label className="field">
          <span>Maximal mit Übertrag</span>
          <div className="with-unit">
            <input type="number" min="1" max="240" inputMode="numeric" {...field("maxLimit")} />
            <span className="mono muted">min</span>
          </div>
        </label>
        <label className="field">
          <span>Abend-To-dos ab</span>
          <div className="with-unit">
            <input type="time" step="900" {...field("abendAb")} />
            <span className="mono muted">Uhr</span>
          </div>
        </label>
        <p className="muted small">Vorher stehen sie eingeklappt unter „Abends“ und zählen nicht am App-Icon. Um diese Uhrzeit kommt eine Mitteilung. Nur volle Viertelstunden.</p>
        {geladen && <OrtFeld ort={ort} onChange={setOrt} />}
        <div className="grid2">
          <label className="field">
            <span>Urlaub von</span>
            <input type="date" {...field("vacationFrom")} />
          </label>
          <label className="field">
            <span>Urlaub bis</span>
            <input type="date" {...field("vacationTo")} />
          </label>
        </div>
        <p className="muted small vacation-help">
          Im Urlaub bleibt Heute leer. In der ersten Nacht danach rücken alle Fälligkeiten um die Urlaubstage nach hinten, Wochentage um volle Wochen.
          Monatsregeln und Deadlines bleiben. Früher zurück? Enddatum auf gestern setzen.
        </p>
        <p className="muted small">
          Heutiges Budget: <span className="mono">{budget ?? "–"}</span> min
        </p>
        <Message msg={msg} />
        <div className="actions start">
          <button type="submit" className="btn primary">
            Speichern
          </button>
        </div>

        {need.items.length > 0 && (
          <div className="demand">
            <div className="demand-head">
              <span>Bedarf</span>
              <span className={`mono${need.over ? " overdue" : ""}`}>
                {formatMinutes(need.total)} min/Tag · Limit {daily}
              </span>
              <Info>
                Durchschnittliche Minuten pro Tag, die deine wiederkehrenden privaten Aufgaben brauchen: Dauer geteilt durch Rhythmus.
                <br />
                Liegt der Bedarf über dem Tageslimit, wächst der Rückstand.
              </Info>
            </div>
            <div className="muted small demand-hint">
              {need.over ? (
                <>
                  Rückstand wächst. Limit auf {need.needed} erhöhen oder Rhythmen strecken.{" "}
                  <button type="button" className="link-btn" onClick={applyLimit}>
                    Limit auf {need.needed} setzen
                  </button>
                </>
              ) : (
                `Passt. ${formatMinutes(daily - need.total)} min/Tag Luft für spontane Aufgaben und Rückstand.`
              )}
            </div>
            {need.items.map((x) => (
              <div key={x.task.id} className="demand-row">
                <span className="name">{x.task.name}</span>
                <span className="mono muted">
                  {x.task.duration}m / {x.task.rhythm}
                </span>
                <span className="mono">{formatMinutes(x.perDay)}</span>
              </div>
            ))}
            {late.count > 0 && (
              <div className="backlog">
                <div className="small">
                  {late.count} überfällig · {late.minutes} min. Neu verteilen legt sie gleichmäßig auf die nächsten Tage, so viel wie neben dem Bedarf
                  ins Limit passt.
                </div>
                <button type="button" className="btn" onClick={redistribute}>
                  Neu verteilen
                </button>
              </div>
            )}
          </div>
        )}
      </form>

      <Tagebuecher api={api} store={store} />

      <div className="panel">
        <div className="demand-head">
          <i className="bi bi-bell" />
          <span>Benachrichtigungen</span>
          <Info>
            <b>ASAP und Deadlines</b>: ASAP-Aufgaben von heute und fällige Deadlines
            <br />
            <b>Was noch offen ist</b>: offene Aufgaben von Heute mit Minuten
            <br />
            Es kommt nur etwas, wenn es etwas zu sagen gibt, und im Urlaub nie.
            <br />
            Uhrzeiten in 15-Minuten-Schritten, sie gelten für alle Geräte.
          </Info>
        </div>
        <div className="notif-list">
          {notifs?.length === 0 && <p className="muted small">Keine Benachrichtigungen.</p>}
          {notifs?.map((n, i) => (
            <div key={i} className="notif-row">
              <input type="time" step="900" aria-label="Uhrzeit" value={n.time} onChange={(e) => setNotif(i, { time: e.target.value })} />
              <select aria-label="Tage" value={n.days} onChange={(e) => setNotif(i, { days: e.target.value })}>
                {Object.entries(NOTIF_DAYS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select className="notif-kind" aria-label="Inhalt" value={n.kind} onChange={(e) => setNotif(i, { kind: e.target.value })}>
                {Object.entries(NOTIF_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button type="button" className="icon-btn small" aria-label="Entfernen" onClick={() => setNotifs((list) => (list ?? []).filter((_, j) => j !== i))}>
                <i className="bi bi-x-lg" />
              </button>
            </div>
          ))}
        </div>
        <div className="actions start">
          <button type="button" className="btn" onClick={() => setNotifs((list) => [...(list ?? []), { time: "19:00", days: "taeglich", kind: "offen" }])}>
            <i className="bi bi-plus-lg" /> Hinzufügen
          </button>
          <button type="button" className="btn primary" onClick={saveNotifs}>
            Speichern
          </button>
        </div>
        <Message msg={notifMsg} />
        <PartnerSwitch api={api} />
        <PushDevice api={api} />
      </div>

      <div className="panel">
        <div className="demand-head">
          <i className="bi bi-flower1" />
          <span>Planta</span>
        </div>
        <p className="muted small">
          Was in Planta zu gießen oder zu düngen ist, steht jeden Morgen als ASAP-Aufgabe ohne Dauer auf heute, eine pro Pflanze mit Raum. Abhaken hakt
          auch in Planta ab. Braucht Planta Premium.
        </p>
        {planta === false && (
          <>
            <p className="small">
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
          <div className="actions start">
            <button type="button" className="btn" onClick={() => plantaCall("sync")}>
              Jetzt abgleichen
            </button>
            <button type="button" className="btn" onClick={() => plantaCall("disconnect")}>
              Trennen
            </button>
          </div>
        )}
        <p className="small">{plantaMsg}</p>
      </div>

      <div className="panel">
        <div className="demand-head">
          <i className="bi bi-mic" />
          <span>Siri-Kurzbefehl</span>
        </div>
        <p className="muted small">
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
        <p className="muted small siri-einkauf">
          <b>Einkaufsliste per Siri:</b> „Hey Siri, Einkauf“, dann zum Beispiel <span className="mono">Milch, 2 Liter Hafermilch und Brot</span>{" "}
          oder <span className="mono">Was steht auf der Liste?</span>. Artikel aus Haushalt und Lebensmittel werden dort abgehakt. Dafür den Kurzbefehl{" "}
          <b>Quarto</b> duplizieren, <b>Einkauf</b> nennen und nur die URL ändern auf{" "}
          <span className="mono url">{`${window.location.origin}/api/einkauf/quick`}</span>. Der Schlüssel bleibt derselbe.
        </p>
      </div>

      <Sicherheit config={api.config} />
      <div className="actions start">
        <button type="button" className="btn" onClick={logout}>
          <i className="bi bi-box-arrow-right" /> Abmelden
        </button>
      </div>
    </section>
  );
}

/** Einstellungen für Konten mit Rolle (ohne To-Do): Mitteilungen, Sicherheit, Abmelden. */
export function KontoEinfach({ api }: { api: TodoApi }) {
  return (
    <section className="konto">
      <div className="panel">
        <div className="demand-head">
          <i className="bi bi-bell" />
          <span>Benachrichtigungen</span>
        </div>
        <PartnerSwitch api={api} />
        <PushDevice api={api} />
      </div>
      <Sicherheit config={api.config} />
      <div className="actions start">
        <button type="button" className="btn" onClick={logout}>
          <i className="bi bi-box-arrow-right" /> Abmelden
        </button>
      </div>
    </section>
  );
}
