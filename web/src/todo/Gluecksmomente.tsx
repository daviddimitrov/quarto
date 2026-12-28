import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { errorText, type TodoApi } from "./api";
import { kandidatLabel, monthName, sunday, wahlTitel, WAHL_NAMEN, weekday, weekdayShort, weekDays, wochen, wochenTitel, type Glueck, type Moment, type Wahl } from "./gluecksmomente";
import { Himmel, naechste, type Szene } from "./sternbild";
import type { TodoStore } from "./store";
import "./gluecksmomente.css";
import { Skeleton } from "../ui";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";
/** So lange sieht man den Stern an seinen Platz fliegen, bevor die Karte verschwindet. */
const FLUG_MS = 3000;

/** Bewegter Sternenhimmel. ort: im Flug die Woche, an der man gerade ist; Wischen meldet die nächste über onOrt. */
function Sterne({ szene, label, className = "", ort = 0, onOrt, onTippe }: { szene: Szene; label: string; className?: string; ort?: number; onOrt?: (i: number) => void; onTippe?: (key: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const props = { szene, ort, onOrt, onTippe };
  const jetzt = useRef(props);
  jetzt.current = props;
  // Neue Woche oder neuer Stern: das Bild baut sich frisch auf
  const start = `${szene.modus}${szene.neu ?? ""}${szene.modus === "flug" ? "" : szene.wochen.map((w) => w.sonntag).join()}`;
  const startRef = useRef(start);
  startRef.current = start;

  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    const ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const himmel = new Himmel(c, getComputedStyle(canvas).fontFamily, ruhig);
    let raf = 0;
    let zuletzt = "";
    let kamera = jetzt.current.ort;
    let dreh = 0;
    let finger: { x: number; y: number; weg: number } | null = null;

    const frame = (ms: number) => {
      raf = requestAnimationFrame(frame);
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      const d = Math.min(2, devicePixelRatio || 1);
      if (canvas.width !== Math.floor(W * d) || canvas.height !== Math.floor(H * d)) {
        canvas.width = Math.floor(W * d);
        canvas.height = Math.floor(H * d);
      }
      if (zuletzt !== startRef.current) {
        zuletzt = startRef.current;
        himmel.neustart(ms / 1000);
        dreh = 0;
      }
      const ziel = jetzt.current.ort;
      if (!finger) kamera = ruhig ? ziel : kamera + (ziel - kamera) * 0.07;
      c.setTransform(d, 0, 0, d, 0, 0);
      himmel.zeichne(jetzt.current.szene, W, H, ms / 1000, kamera, dreh);
    };
    const sichtbar = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf);
      if (e.isIntersecting) raf = requestAnimationFrame(frame);
    });
    sichtbar.observe(canvas);

    const down = (e: PointerEvent) => {
      finger = { x: e.offsetX, y: e.offsetY, weg: 0 };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!finger) return;
      const dx = e.offsetX - finger.x;
      finger = { x: e.offsetX, y: e.offsetY, weg: finger.weg + Math.hypot(dx, e.offsetY - finger.y) };
      dreh += dx / 110;
      const { szene: s, onOrt: melde, ort: alt } = jetzt.current;
      if (s.modus !== "flug") return;
      kamera = Math.max(-0.3, Math.min(s.wochen.length - 0.7, kamera - dx / (canvas.clientWidth * 0.45)));
      const neu = naechste(kamera, s.wochen.length);
      if (neu !== alt) melde?.(neu);
    };
    const up = () => {
      const f = finger;
      finger = null;
      if (!f || f.weg > 9) return;
      const weit = (t: { x: number; y: number }) => Math.hypot(t.x - f.x, t.y - f.y);
      const treffer = himmel.treffer.filter((t) => weit(t) < t.r).sort((a, b) => weit(a) - weit(b))[0];
      if (treffer) jetzt.current.onTippe?.(treffer.key);
    };
    const cancel = () => {
      finger = null;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", cancel);
    return () => {
      cancelAnimationFrame(raf);
      sichtbar.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", cancel);
    };
  }, []);

  return <canvas ref={ref} className={`gm-himmel ${className}`} role="img" aria-label={label} />;
}

/** Zeile in Heute, die beim Antippen zur Karte mit der Frage aufklappt. In Heute für heute, mit Knöpfen für verpasste Tage der Woche; auf der Seite für einen festen Tag. */
export function GlueckEintrag({ glueck, api, store, tag, onDone }: { glueck: Glueck; api: TodoApi; store: TodoStore; tag?: string; onDone?: () => void }) {
  const [datum, setDatum] = useState(tag ?? glueck.heute);
  const days = weekDays(glueck);
  const old = days.find((d) => d.datum === datum)?.moment;
  const [text, setText] = useState(old?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Nach dem Speichern: Stand mit dem neuen Stern, solange er fliegt
  const [saved, setSaved] = useState<Glueck | null>(null);
  const [auf, setAuf] = useState(!!tag);
  const missed = tag ? [] : days.filter((d) => !d.moment && d.datum < glueck.heute);
  const today = datum === glueck.heute;

  const save = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.saveGlueck(datum, { text: value });
      const finish = () => {
        store.setGlueck(next);
        setSaved(null);
        setBusy(false);
        setText("");
        setDatum(next.heute);
        onDone?.();
      };
      if (!value || old?.text) return finish();
      (document.activeElement as HTMLElement | null)?.blur();
      setSaved(next);
      setTimeout(finish, FLUG_MS);
    } catch (e) {
      setError(errorText(e, NO_NET));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && !busy) void save(text.trim());
  };
  const woche = wochen(saved ?? glueck).find((w) => w.sonntag === sunday(datum)) ?? { sonntag: sunday(datum), momente: [] };

  if (!auf)
    return (
      <button type="button" className="mp-card" aria-expanded={false} onClick={() => setAuf(true)}>
        <Sterne szene={{ modus: "woche", wochen: [woche], ohneText: true }} label="Sternbild dieser Woche" className="punkt" />
        <span className="mp-text">
          <strong>Glücksmoment</strong>
          <small>Was war heute schön?</small>
        </span>
        <i className="bi bi-chevron-right" />
      </button>
    );
  return (
    <section className="gm-card gm-frage">
      {/* Das Sternbild erscheint erst mit dem neuen Stern, vorher steht dort das Eingabefeld */}
      <Sterne szene={{ modus: "woche", wochen: saved ? [woche] : [], neu: saved ? datum : undefined, ohneText: true, mitte: 0.78 }} label="Sternbild dieser Woche" />
      <div className="gm-body">
        {saved ? (
          <div className="gm-saved" role="status">
            <span className="gm-kicker">Dein neuer Stern</span>
            <strong>{text}</strong>
          </div>
        ) : (
          <>
            <div className="gm-kopf">
              <label className="gm-q" htmlFor="gm-text">
                {today ? "Dein Glücksmoment heute?" : `Dein Glücksmoment am ${weekday(datum)}?`}
              </label>
              {today && !old && (
                <button type="button" className="gm-skip" disabled={busy} onClick={() => void save("")}>
                  Heute nicht
                </button>
              )}
            </div>
            <form className="gm-in" autoComplete="off" onSubmit={submit}>
              <input id="gm-text" type="text" autoFocus maxLength={200} enterKeyHint="done" placeholder="Etwas Kleines reicht" value={text} onChange={(e) => setText(e.target.value)} />
              <button type="submit" aria-label="Speichern" disabled={!text.trim() || busy}>
                <i className="bi bi-arrow-up" />
              </button>
            </form>
            {error && <p className="gm-error" role="alert">{error}</p>}
            {missed.length > 0 && (
              <div className="gm-links">
                <span className="muted">Nachtragen:</span>
                {missed.map((d) => (
                  <button key={d.datum} type="button" className={datum === d.datum ? "on" : ""} aria-label={`${weekday(d.datum)} nachtragen`} aria-pressed={datum === d.datum} onClick={() => setDatum(datum === d.datum ? glueck.heute : d.datum)}>
                    {weekdayShort(d.datum)}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** Vollbild über der App. */
export function Sheet({ label, className = "", onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={`gm-sheet ${className}`} aria-label={label} onClose={onClose}>
      <button type="button" className="gm-x" aria-label="Schließen" onClick={onClose}>
        <i className="bi bi-x-lg" />
      </button>
      {children}
    </dialog>
  );
}

const FRAGE = { 1: "Welcher war der schönste?", 2: "Welcher überstrahlt den Monat?", 3: "Dein Glücksmoment des Jahres?" };
const FERTIG = { 1: "Moment der Woche", 2: "Moment des Monats", 3: "Moment des Jahres" };

/** Karte „Glücksmoment der Woche/des Monats/des Jahres“ und die Wahl dahinter. */
export function GlueckWahl({ glueck, wahl, api, store, onDone }: { glueck: Glueck; wahl: Wahl; api: TodoApi; store: TodoStore; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const momente = glueck.momente.filter((m) => wahl.kandidaten.includes(m.datum));
  // Golden leuchtet nur, was gerade gewählt ist
  const bilder = wochen(glueck)
    .filter((w) => w.momente.some((m) => wahl.kandidaten.includes(m.datum)))
    .map((w) => ({ ...w, momente: w.momente.map((m) => ({ ...m, stufe: m.datum === pick ? 1 : 0 })) }));
  const szene: Szene = { modus: wahl.stufe === 1 ? "woche" : "raster", wochen: bilder, auswahl: pick, ohneText: true };
  // In der Woche tippt man auf einen Stern, sonst auf das Sternbild einer Woche
  const tippe = (key: string) => setPick(wahl.kandidaten.find((k) => k === key || (wahl.stufe > 1 && sunday(k) === key)) ?? pick);

  const save = async () => {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.saveGlueck(pick, { stufe: wahl.stufe });
      onDone();
      setOpen(false);
      store.setGlueck(next);
    } catch (e) {
      setError(errorText(e, NO_NET));
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="gm-card gm-wahl" onClick={() => setOpen(true)}>
        <Sterne szene={{ modus: "woche", wochen: bilder.slice(-1), ohneText: true }} label="Sternbild" className="klein" />
        <span className="gm-body">
          <span className="gm-kicker">{wahlTitel(wahl)}</span>
          <span className="gm-q">{WAHL_NAMEN[wahl.stufe]} wählen</span>
        </span>
        <i className="bi bi-chevron-right" />
      </button>
      {open && (
        <Sheet label={WAHL_NAMEN[wahl.stufe]} onClose={() => setOpen(false)}>
          <div className="gm-kicker">{wahlTitel(wahl)}</div>
          <h2>{FRAGE[wahl.stufe]}</h2>
          <Sterne szene={szene} label="Deine Sterne zur Wahl" onTippe={tippe} />
          <div className="gm-pills" role="radiogroup" aria-label={WAHL_NAMEN[wahl.stufe]}>
            {momente.map((m) => (
              <button key={m.datum} type="button" role="radio" aria-checked={pick === m.datum} className={pick === m.datum ? "on" : ""} onClick={() => setPick(m.datum)}>
                <small>{kandidatLabel(wahl.stufe, m.datum)}</small>
                {m.text}
              </button>
            ))}
          </div>
          {error && <p className="gm-error" role="alert">{error}</p>}
          <button type="button" className="gm-go" disabled={!pick || busy} onClick={() => void save()}>
            {FERTIG[wahl.stufe]}
          </button>
        </Sheet>
      )}
    </>
  );
}

type Ansicht = "woche" | "monat" | "jahr";
const ANSICHTEN: [Ansicht, string][] = [["woche", "Woche"], ["monat", "Monat"], ["jahr", "Jahr"]];
/** Beim Abfliegen des Jahres bleibt jede Woche so lange stehen. */
const WOCHE_MS = 1700;

function Liste({ momente, stufe }: { momente: Moment[]; stufe: 1 | 2 }) {
  return (
    <ul className="gm-list">
      {momente.map((m) => (
        <li key={m.datum} className={m.stufe ? "gold" : ""}>
          <small>{kandidatLabel(stufe, m.datum)}</small>
          <span>{m.text}</span>
          {m.stufe > 0 && <em>{["", "Woche", "Monat", "Jahr"][m.stufe]}</em>}
        </li>
      ))}
    </ul>
  );
}

/** Sammlung: eine Woche als Sternbild, ein Monat nebeneinander, das Jahr als Flug von Woche zu Woche. */
export function Gluecksmomente({ api, store, onWahl }: { api: TodoApi; store: TodoStore; onWahl: () => void }) {
  const glueck = store.getState().glueck;
  const [edit, setEdit] = useState<string | null>(null);
  const [ansicht, setAnsicht] = useState<Ansicht>("woche");
  // Sonntag der Woche, bei der man gerade ist, gilt für alle drei Ansichten. null = die neueste
  const [sonntag, setSonntag] = useState<string | null>(null);
  const [auswahl, setAuswahl] = useState<string | null>(null);
  const [autopilot, setAutopilot] = useState(false);

  const alle = glueck ? wochen(glueck) : [];
  const gefunden = alle.findIndex((w) => w.sonntag === sonntag);
  const i = gefunden < 0 ? alle.length - 1 : gefunden;
  const geheZu = (n: number) => {
    setSonntag(alle[n].sonntag);
    setAuswahl(null);
  };
  const naechsterHalt = alle[i + 1]?.sonntag;
  useEffect(() => {
    if (!autopilot) return;
    if (!naechsterHalt) return setAutopilot(false);
    const timer = setTimeout(() => setSonntag(naechsterHalt), WOCHE_MS);
    return () => clearTimeout(timer);
  }, [autopilot, naechsterHalt]);

  if (!glueck) return <Skeleton rows={4} />;
  const w = alle[i];
  const monat = w.sonntag.slice(0, 7);
  const jahr = w.sonntag.slice(0, 4);
  const imMonat = alle.filter((x) => x.sonntag.startsWith(monat));
  const laufend = w.sonntag === sunday(glueck.heute);
  const beste = w.momente.find((m) => m.stufe > 0);
  const jahresbester = glueck.momente.find((m) => m.stufe === 3 && sunday(m.datum).startsWith(jahr));
  const [zurueck, vor] =
    ansicht === "monat"
      ? [alle.findIndex((x) => x === imMonat[0]) - 1, alle.findIndex((x) => x === imMonat[imMonat.length - 1]) + 1]
      : [i - 1, i + 1];
  const szene: Szene = ansicht === "woche" ? { modus: "woche", wochen: [w], auswahl } : ansicht === "monat" ? { modus: "raster", wochen: imMonat } : { modus: "flug", wochen: alle };
  const name = beste ? `„${beste.text}“` : laufend ? "Diese Woche" : "Sternbild der Woche";
  const [kicker, titel] = ansicht === "woche" ? [wochenTitel(w.sonntag), name] : ansicht === "monat" ? [jahr, monthName(w.sonntag)] : [monthName(w.sonntag), jahr];
  const wechsle = (a: Ansicht) => {
    setAnsicht(a);
    setAuswahl(null);
    setAutopilot(false);
  };
  const tippe = (key: string) => {
    if (ansicht === "woche") return setAuswahl(key);
    setSonntag(key);
    wechsle("woche");
  };
  const pfeil = (n: number, icon: string, label: string) => (
    <button
      type="button"
      aria-label={label}
      disabled={!alle[n]}
      onClick={() => {
        setAutopilot(false);
        geheZu(n);
      }}
    >
      <i className={`bi ${icon}`} />
    </button>
  );

  return (
    <div className="gm-page">
      {glueck.wahl && <GlueckWahl key={glueck.wahl.stufe + glueck.wahl.kandidaten[0]} glueck={glueck} wahl={glueck.wahl} api={api} store={store} onDone={onWahl} />}
      {edit && <GlueckEintrag key={edit} tag={edit} glueck={glueck} api={api} store={store} onDone={() => setEdit(null)} />}
      <div className="seg seg-small" role="tablist" aria-label="Zeitraum">
        {ANSICHTEN.map(([a, label]) => (
          <button key={a} type="button" role="tab" aria-selected={ansicht === a} className={ansicht === a ? "active" : ""} onClick={() => wechsle(a)}>
            {label}
          </button>
        ))}
      </div>
      <section className="gm-stage">
        <Sterne
          szene={szene}
          ort={i}
          label={`Sternenhimmel: ${kicker}, ${titel}`}
          onTippe={tippe}
          onOrt={(n) => {
            setAutopilot(false);
            geheZu(n);
          }}
        />
        <div className="gm-oben">
          <small>{kicker}</small>
          <h2>{titel}</h2>
        </div>
        <div className="gm-unten">
          {pfeil(zurueck, "bi-chevron-left", "Zurück")}
          {ansicht === "jahr" && (
            <span className="gm-wo">
              <small>{wochenTitel(w.sonntag)}</small>
              <strong>{beste?.text ?? w.momente[0]?.text ?? "Noch leer"}</strong>
            </span>
          )}
          {pfeil(vor, "bi-chevron-right", "Weiter")}
        </div>
      </section>
      {ansicht === "jahr" && alle.length > 1 && (
        <button
          type="button"
          className="gm-go gm-flug"
          onClick={() => {
            if (!autopilot) geheZu(alle.findIndex((x) => x.sonntag.startsWith(jahr)));
            setAutopilot(!autopilot);
          }}
        >
          {autopilot ? "Anhalten" : `${jahr} abfliegen`}
        </button>
      )}
      {ansicht === "jahr" && jahresbester && (
        <div className="gm-best">
          <span className="gm-kicker">Glücksmoment des Jahres</span>
          <strong>{jahresbester.text}</strong>
        </div>
      )}
      {ansicht === "woche" && laufend ? (
        <section className="gm-week">
          {weekDays(glueck).map(({ datum, moment }) => (
            <button key={datum} type="button" className={moment?.stufe ? "gold" : ""} aria-expanded={edit === datum} onClick={() => setEdit(edit === datum ? null : datum)}>
              <small>{weekdayShort(datum)}</small>
              <span className={moment?.text ? "" : "muted"}>{moment ? moment.text || "Heute nicht" : "Eintragen"}</span>
              <i className={`bi ${moment ? "bi-pencil" : "bi-plus-lg"}`} />
            </button>
          ))}
        </section>
      ) : (
        <Liste momente={ansicht === "monat" ? imMonat.flatMap((x) => x.momente) : w.momente} stufe={ansicht === "monat" ? 2 : 1} />
      )}
    </div>
  );
}
