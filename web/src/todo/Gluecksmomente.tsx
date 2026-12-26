import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { errorText, type TodoApi } from "./api";
import { balls, kandidatLabel, monthMoments, monthName, wahlTitel, WAHL_NAMEN, weekday, weekdayShort, weekDays, years, type Glueck, type Moment, type Wahl } from "./gluecksmomente";
import type { TodoStore } from "./store";
import "./gluecksmomente.css";
import { Skeleton } from "../ui";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";
/** So lange sieht man die Kugel fallen, bevor die Karte verschwindet. */
const DROP_MS = 1900;

/** Glas mit einer Kugel je Moment, Gewähltes ist golden. drop: die letzte Kugel fällt hinein. */
function Jar({ momente, width, big = false, drop = false }: { momente: Moment[]; width: number; big?: boolean; drop?: boolean }) {
  const r = big ? 11.5 : 6.6;
  const list = balls(momente.map((m) => m.stufe), r);
  return (
    <svg className="gm-jar" width={width} height={width * 1.3} viewBox="0 0 100 130" aria-hidden="true">
      <defs>
        {[["pink", "#FFE3F4", "#FF6EC1", "#B0308A"], ["lila", "#EDE8FF", "#9D8CFF", "#5B45D6"], ["gold", "#FFF6DC", "#FFC861", "#FF8A3D"]].map(([id, a, b, c]) => (
          <radialGradient key={id} id={`gm-${id}`} cx=".35" cy=".3">
            <stop offset="0" stopColor={a} />
            <stop offset=".45" stopColor={b} />
            <stop offset="1" stopColor={c} />
          </radialGradient>
        ))}
        {[["glow", "#EC4FA8", ".4"], ["shine", "#FFA84D", ".9"]].map(([id, c, o]) => (
          <radialGradient key={id} id={`gm-${id}`}>
            <stop offset="0" stopColor={c} stopOpacity={o} />
            <stop offset="1" stopColor={c} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      {list.length > 0 && <ellipse cx="50" cy="88" rx="50" ry="42" fill="url(#gm-glow)" />}
      <path d="M26 20Q26 28 17 33Q10 38 10 48V108Q10 122 24 122H76Q90 122 90 108V48Q90 38 83 33Q74 28 74 20Z" fill="rgba(255,255,255,.06)" stroke="rgba(252,239,255,.5)" strokeWidth="1.6" />
      {list.map((b, i) => (
        <g key={i} className={drop && i === list.length - 1 ? "gm-drop" : undefined}>
          {b.gold && <circle cx={b.x} cy={b.y} r={r * 1.9} fill="url(#gm-shine)" />}
          <circle cx={b.x} cy={b.y} r={r * 0.95} fill={`url(#gm-${b.gold ? "gold" : b.pink ? "pink" : "lila"})`} />
        </g>
      ))}
      <path d="M18 50V100" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".28" />
      <g className={drop ? "gm-lid" : undefined}>
        <rect x="22" y="8" width="56" height="13" rx="5" fill="#FFA84D" />
        <rect x="22" y="8" width="56" height="5" rx="2.5" fill="#FFD36B" />
      </g>
    </svg>
  );
}

/** Karte mit der Frage. In Heute für heute, mit Knöpfen für verpasste Tage der Woche; auf der Seite für einen festen Tag. */
export function GlueckEintrag({ glueck, api, store, tag, onDone }: { glueck: Glueck; api: TodoApi; store: TodoStore; tag?: string; onDone?: () => void }) {
  const [datum, setDatum] = useState(tag ?? glueck.heute);
  const days = weekDays(glueck);
  const old = days.find((d) => d.datum === datum)?.moment;
  const [text, setText] = useState(old?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Nach dem Speichern: Stand mit der neuen Kugel, solange sie fällt
  const [saved, setSaved] = useState<Glueck | null>(null);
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
      setTimeout(finish, DROP_MS);
    } catch (e) {
      setError(errorText(e, NO_NET));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && !busy) void save(text.trim());
  };
  // Die neue Kugel liegt immer obenauf, auch bei einem nachgetragenen Tag
  const moments = weekDays(saved ?? glueck).flatMap((d) => (d.moment?.text ? [d.moment] : []));
  if (saved) moments.sort((a, b) => Number(a.datum === datum) - Number(b.datum === datum));

  return (
    <section className="gm-card">
      <Jar momente={moments} width={84} big drop={!!saved} />
      <div className="gm-body">
        {saved ? (
          <div className="gm-saved" role="status">
            <span className="gm-kicker">Im Glas</span>
            <strong>{text}</strong>
          </div>
        ) : (
          <>
            <label className="gm-q" htmlFor="gm-text">
              {today ? "Was war heute dein Glücksmoment?" : `Was war am ${weekday(datum)} dein Glücksmoment?`}
            </label>
            <form className="gm-in" autoComplete="off" onSubmit={submit}>
              <input id="gm-text" type="text" maxLength={200} enterKeyHint="done" placeholder="Etwas Kleines reicht" value={text} onChange={(e) => setText(e.target.value)} />
              <button type="submit" aria-label="Ins Glas legen" disabled={!text.trim() || busy}>
                <i className="bi bi-arrow-up" />
              </button>
            </form>
            {error && <p className="gm-error" role="alert">{error}</p>}
            <div className="gm-links">
              {missed.length > 0 && <span className="muted">Nachtragen:</span>}
              {missed.map((d) => (
                <button key={d.datum} type="button" className={datum === d.datum ? "on" : ""} aria-label={`${weekday(d.datum)} nachtragen`} aria-pressed={datum === d.datum} onClick={() => setDatum(datum === d.datum ? glueck.heute : d.datum)}>
                  {weekdayShort(d.datum)}
                </button>
              ))}
              {today && !old && (
                <button type="button" className="gm-skip" disabled={busy} onClick={() => void save("")}>
                  Heute nicht
                </button>
              )}
            </div>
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
const FERTIG = { 1: "Ins Monatsglas legen", 2: "Moment des Monats", 3: "Moment des Jahres" };

/** Karte „Glücksmoment der Woche/des Monats/des Jahres“ und die Wahl dahinter. */
export function GlueckWahl({ glueck, wahl, api, store, onDone }: { glueck: Glueck; wahl: Wahl; api: TodoApi; store: TodoStore; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const momente = glueck.momente.filter((m) => wahl.kandidaten.includes(m.datum));
  // Im Glas leuchtet nur, was gerade gewählt ist
  const shown = momente.map((m) => ({ ...m, stufe: m.datum === pick ? 1 : 0 }));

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
        <Jar momente={shown} width={64} big />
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
          <Jar momente={shown} width={150} big />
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

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));

/** Sammlung: laufende Woche, darunter je Jahr ein Regal mit einem Glas pro Monat. */
export function Gluecksmomente({ api, store, onWahl }: { api: TodoApi; store: TodoStore; onWahl: () => void }) {
  const glueck = store.getState().glueck;
  const [edit, setEdit] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  if (!glueck) return <Skeleton rows={4} />;
  const days = weekDays(glueck);
  const opened = month ? monthMoments(glueck, month) : [];
  return (
    <div className="gm-page">
      {glueck.heute < glueck.start && <p className="gm-note">Am Montag, 28. Dezember, geht es los. Dann fragt Quarto dich jeden Abend nach deinem Glücksmoment.</p>}
      {glueck.wahl && <GlueckWahl key={glueck.wahl.stufe + glueck.wahl.kandidaten[0]} glueck={glueck} wahl={glueck.wahl} api={api} store={store} onDone={onWahl} />}
      {edit && <GlueckEintrag key={edit} tag={edit} glueck={glueck} api={api} store={store} onDone={() => setEdit(null)} />}
      {days.length > 0 && (
        <section className="gm-week">
          <h2>Diese Woche</h2>
          {days.map(({ datum, moment }) => (
            <button key={datum} type="button" className={moment?.stufe ? "gold" : ""} aria-expanded={edit === datum} onClick={() => setEdit(edit === datum ? null : datum)}>
              <small>{weekdayShort(datum)}</small>
              <span className={moment?.text ? "" : "muted"}>{moment ? moment.text || "Heute nicht" : "Eintragen"}</span>
              <i className={`bi ${moment ? "bi-pencil" : "bi-plus-lg"}`} />
            </button>
          ))}
        </section>
      )}
      {years(glueck).map((year) => {
        const best = glueck.momente.find((m) => m.stufe === 3 && monthMoments(glueck, year).includes(m));
        return (
          <section key={year} className="gm-year">
            <h2>{year}</h2>
            {best && (
              <div className="gm-best">
                <span className="gm-kicker">Glücksmoment des Jahres</span>
                <strong>{best.text}</strong>
              </div>
            )}
            <div className="gm-shelf">
              {MONTHS.map((mm) => {
                const key = `${year}-${mm}`;
                const list = monthMoments(glueck, key);
                const top = list.find((m) => m.stufe >= 2);
                return (
                  <button key={key} type="button" disabled={!list.length} onClick={() => setMonth(key)}>
                    <Jar momente={list} width={82} />
                    <span>{monthName(`${key}-01`)}</span>
                    {top && <small>{top.text}</small>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      {month && (
        <Sheet label={monthName(`${month}-01`)} onClose={() => setMonth(null)}>
          <div className="gm-kicker">{month.slice(0, 4)}</div>
          <h2>{monthName(`${month}-01`)}</h2>
          <Jar momente={opened} width={150} />
          <ul className="gm-list">
            {opened.map((m) => (
              <li key={m.datum} className={m.stufe ? "gold" : ""}>
                <small>{kandidatLabel(2, m.datum)}</small>
                <span>{m.text}</span>
                {m.stufe > 0 && <em>{["", "Woche", "Monat", "Jahr"][m.stufe]}</em>}
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </div>
  );
}
