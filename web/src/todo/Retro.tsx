import { useEffect, useRef, useState, type ReactNode } from "react";

import { errorText, type TodoApi } from "./api";
import { Sheet } from "./Gluecksmomente";
import { beantwortet, beide, beimThema, blaettern, datumText, entwurf, fragen, GEFUEHLE, mitgenommen, NAEHE, PAUSE_MINUTEN, pauseText, SCHRITT, seiten, tagText, WORTE, WUNSCH, zuDenWuenschen, type Seite } from "./retro";
import type { TodoStore } from "./store";
import type { RetroAntworten, RetroData, RetroFrueher, RetroGespraech, RetroHerz, RetroRunde } from "./types";
import "./tagebuch.css";
import "./auszeit.css";
import "./retro.css";

const CACHE = "retro";
const NO_NET = "Gerade nicht gespeichert. Prüf kurz deine Verbindung.";
type Offen = "ausfuellen" | "gespraech" | "meine" | RetroFrueher | null;

/** Retro Romantico: jeder füllt still aus, dann führt die App beide an einem Handy hindurch. */
export function Retro({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [data, setData] = useState<RetroData | null>(() => store.cached<RetroData>(CACHE));
  const [offen, setOffen] = useState<Offen>(null);
  const [message, setMessage] = useState("");

  const keep = (next: RetroData) => {
    setData(next);
    setMessage("");
    store.remember(CACHE, next);
  };

  useEffect(() => {
    const load = () => {
      api
        .retro()
        .then(keep)
        .catch(() => setMessage("Retro nicht erreichbar."));
    };
    load();
    // Der andere kann inzwischen fertig sein: beim Zurückkommen neu laden
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!data) return <div className="empty">{message || "Wird geladen …"}</div>;

  const { runde, frueher } = data;
  const ich = runde?.personen.find((p) => p.ich);
  const du = runde?.personen.find((p) => !p.ich)?.name ?? "";
  const zu = () => setOffen(null);

  return (
    <section className="rx">
      {message && (
        <p className="small muted" role="status">
          {message}
        </p>
      )}
      <div className="panel rx-panel">
        {!runde && data.naechste && (
          <>
            <h2>Nächste Retro am {tagText(data.naechste)}</h2>
            <p>Bis dahin nehmt ihr das hier mit.</p>
            <Mitgenommen retro={frueher[0]} />
          </>
        )}
        {runde && runde.bereit && (
          <>
            <h2>Ihr seid beide fertig</h2>
            <Herz personen={runde.personen} />
            <button type="button" className="tb-knopf" onClick={() => setOffen("gespraech")}>
              {runde.gespraech.seite ? "Weitermachen" : "Zusammen starten"}
            </button>
          </>
        )}
        {runde && !runde.bereit && (
          <>
            <h2>{ich?.fertig ? "Du bist fertig" : "Zeit für eure Retro"}</h2>
            <Herz personen={runde.personen} />
            <button type="button" className="tb-knopf" onClick={() => setOffen(ich?.fertig ? "meine" : "ausfuellen")}>
              {ich?.fertig ? "Meine Antworten" : ich?.antworten ? "Weitermachen" : "Ausfüllen, etwa 10 Minuten"}
            </button>
          </>
        )}
      </div>

      {frueher.length > 0 && (
        <>
          <div className="section-head static rx-frueher">
            <span>Frühere</span>
            <span className="rule" />
          </div>
          {frueher.map((r) => (
            <button key={r.nr} type="button" className="gift-row rx-alt" onClick={() => setOffen(r)}>
              <span className="gift-main">
                <span className="gift-title">{datumText(r.datum)}</span>
                <span className="gift-sub">{mitgenommen(r.personen, r.gespraech)[0]?.text}</span>
              </span>
              <i className="bi bi-chevron-right" aria-hidden="true" />
            </button>
          ))}
        </>
      )}

      {offen === "ausfuellen" && runde && <Ausfuellen data={data} runde={runde} du={du} api={api} keep={keep} onClose={zu} />}
      {offen === "gespraech" && runde?.bereit && <Gespraech runde={runde} data={data} api={api} keep={keep} onClose={zu} />}
      {offen === "meine" && ich?.antworten && (
        <Sheet label="Meine Antworten" className="rx-sheet" onClose={zu}>
          <h2>Meine Antworten</h2>
          <Antworten a={ich.antworten} />
          <button type="button" className="tb-knopf" onClick={() => setOffen("ausfuellen")}>
            Ändern
          </button>
        </Sheet>
      )}
      {offen && typeof offen === "object" && (
        <Sheet label="Frühere Retro" className="rx-sheet" onClose={zu}>
          <h2>{datumText(offen.datum)}</h2>
          <h3>Das habt ihr mitgenommen</h3>
          <Mitgenommen retro={offen} />
          {offen.personen.map((p) => (
            <div key={p.name}>
              <h3>{p.name}</h3>
              <Antworten a={p.antworten} />
            </div>
          ))}
        </Sheet>
      )}
    </section>
  );
}

// ---------- Bausteine ----------

const HAELFTEN = ["M47 82 C16 58 2 42 2 24 C2 10 13 2 24 2 C34 2 43 7 47 15 Z", "M53 82 C84 58 98 42 98 24 C98 10 87 2 76 2 C66 2 57 7 53 15 Z"];

/** Wer schon ausgefüllt hat: je Person leuchtet eine Hälfte. */
function Herz({ personen }: { personen: RetroRunde["personen"] }) {
  const namen = personen.map((p) => (
    <b key={p.name} className={p.fertig ? "on" : ""}>
      {p.name}
    </b>
  ));
  return (
    <div className="rx-herz" role="img" aria-label={personen.map((p) => `${p.name} ${p.fertig ? "ist fertig" : "füllt noch aus"}`).join(", ")}>
      {namen[0]}
      <svg viewBox="0 0 100 84">
        <linearGradient id="rx-verlauf" x2="1" y2="1">
          <stop stopColor="#6BF5E0" />
          <stop offset="1" stopColor="#1B8FA6" />
        </linearGradient>
        {HAELFTEN.map((d, i) => (
          <path key={d} d={d} className={personen[i]?.fertig ? "on" : ""} />
        ))}
      </svg>
      {namen[1]}
    </div>
  );
}

function Mitgenommen({ retro }: { retro: Pick<RetroFrueher, "gespraech"> & { personen: { name: string; antworten: RetroAntworten | null }[] } }) {
  return (
    <dl className="rx-liste">
      {mitgenommen(retro.personen, retro.gespraech).map((m) => (
        <div key={m.titel + m.text}>
          <dt>{m.titel}</dt>
          <dd>
            {m.text}
            {m.antwort && <small>{m.antwort}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Antworten({ a }: { a: RetroAntworten }) {
  const h = a.herz;
  const zeilen: [string, string][] = [
    ["Nähe", a.naehe ? NAEHE[a.naehe - 1] : ""],
    ["Unser Monat", a.worte.join(", ")],
    ["Was dahintersteckt", a.dahinter],
    ...a.danke.map((d): [string, string] => ["Danke", [d.was, d.zeigt].filter(Boolean).join("\n")]),
    ["Nicht vergessen", a.moment],
    ["Gut hinbekommen", a.gelungen],
    ...(h.nichts
      ? []
      : ([
          ["Auf dem Herzen", h.situation],
          ["Ich fühle mich dabei", h.gefuehle.join(", ")],
          ["Ich brauche", h.brauche],
          ["Von außen gesehen", h.blick],
          ["Mein Anteil", h.anteil],
        ] as [string, string][])),
    ["Mein Wunsch", a.wunsch],
  ];
  return (
    <dl className="rx-liste">
      {zeilen
        .filter(([, text]) => text)
        .map(([titel, text], i) => (
          <div key={i}>
            <dt>{titel}</dt>
            <dd>{text}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Zurück und die fünf Schritte. */
function Kopf({ schritt, onZurueck }: { schritt: number; onZurueck?: () => void }) {
  return (
    <div className="az-kopf">
      {onZurueck && (
        <button type="button" aria-label="Zurück" onClick={onZurueck}>
          <i className="bi bi-chevron-left" />
        </button>
      )}
      <div className="tb-schritte" role="img" aria-label={schritt < 5 ? `Schritt ${schritt + 1} von 5` : "Abschluss"}>
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} className={i < schritt ? "on" : i === schritt ? "jetzt" : ""} />
        ))}
      </div>
    </div>
  );
}

function Feld({ label, frei, value, onChange, max = 2000 }: { label: string; frei?: boolean; value: string; onChange: (text: string) => void; max?: number }) {
  return (
    <label className="rx-feld">
      <span>
        {label}
        {frei && <small> freiwillig</small>}
      </span>
      <textarea rows={3} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Chips({ label, alle, gewaehlt, max = alle.length, onChange }: { label: string; alle: string[]; gewaehlt: string[]; max?: number; onChange: (worte: string[]) => void }) {
  return (
    <div className="rx-worte" role="group" aria-label={label}>
      {alle.map((w) => {
        const an = gewaehlt.includes(w);
        return (
          <button key={w} type="button" className={an ? "on" : ""} aria-pressed={an} disabled={!an && gewaehlt.length >= max} onClick={() => onChange(an ? gewaehlt.filter((x) => x !== w) : [...gewaehlt, w])}>
            {w}
          </button>
        );
      })}
    </div>
  );
}

function Naehe({ wert, onChange }: { wert: number; onChange?: (wert: number) => void }) {
  return (
    <div className="rx-naehe">
      <div role={onChange ? "group" : "img"} aria-label={onChange ? "Nähe" : NAEHE[wert - 1]}>
        {NAEHE.map((text, i) => (onChange ? <button key={text} type="button" aria-label={text} aria-pressed={wert === i + 1} className={wert === i + 1 ? "on" : ""} onClick={() => onChange(i + 1)} /> : <i key={text} className={wert === i + 1 ? "on" : ""} />))}
      </div>
      {onChange && (
        <p aria-hidden="true">
          <span>weit weg</span>
          <span>ganz nah</span>
        </p>
      )}
    </div>
  );
}

const PHASEN = [
  { text: "Ein", ms: 4000, groesse: 0.92 },
  { text: "Noch etwas", ms: 1500, groesse: 1 },
  { text: "Aus", ms: 5000, groesse: 0.55 },
];

/** Leuchtender Kreis im Atemtakt: durch die Nase ein, ein Stück nach, lang aus. Sechsmal dauert etwa eine Minute. */
function Atmen({ zuege, onFertig }: { zuege: number; onFertig: () => void }) {
  // -1 ist ein kurzer Moment zum Ankommen
  const [takt, setTakt] = useState(-1);
  const fertig = useRef(onFertig);
  fertig.current = onFertig;
  useEffect(() => {
    if (takt >= zuege * PHASEN.length) {
      fertig.current();
      return;
    }
    const timer = setTimeout(() => setTakt(takt + 1), takt < 0 ? 2000 : PHASEN[takt % PHASEN.length].ms);
    return () => clearTimeout(timer);
  }, [takt, zuege]);
  const phase = takt < 0 ? null : PHASEN[takt % PHASEN.length];
  const rest = Math.max(1, zuege - Math.floor(Math.max(0, takt) / PHASEN.length));
  return (
    <>
      <div className="rx-atem">
        <div className="rx-kreis" style={{ ["--g" as string]: phase?.groesse ?? 0.55, ["--ms" as string]: `${phase?.ms ?? 0}ms` }}>
          <i />
          <i />
          <i />
          <b>{phase?.text ?? ""}</b>
        </div>
        <p>Durch die Nase ein. Noch ein kleines Stück nach. Und lang durch den Mund aus.</p>
        <small>{rest === 1 ? "Ein Atemzug" : `Noch ${rest} Atemzüge`}</small>
      </div>
      <button type="button" className="rx-leise" onClick={onFertig}>
        Überspringen
      </button>
    </>
  );
}

/** Speichert nacheinander, damit ein langsamer älterer Stand keinen neueren überschreibt. */
function useSpeichern(keep: (data: RetroData) => void) {
  const reihe = useRef<Promise<unknown>>(Promise.resolve());
  const [fehler, setFehler] = useState("");
  const speichern = (tun: () => Promise<RetroData>): Promise<boolean> => {
    const lauf = reihe.current.then(tun).then(
      (data) => {
        setFehler("");
        keep(data);
        return true;
      },
      (e: unknown) => {
        setFehler(errorText(e, NO_NET));
        return false;
      },
    );
    reihe.current = lauf;
    return lauf;
  };
  return { fehler, speichern };
}

const Fehler = ({ text }: { text: string }) =>
  text ? (
    <p className="rx-fehler" role="alert">
      {text}
    </p>
  ) : null;

// ---------- Still ausfüllen ----------

function Ausfuellen({ data, runde, du, api, keep, onClose }: { data: RetroData; runde: RetroRunde; du: string; api: TodoApi; keep: (data: RetroData) => void; onClose: () => void }) {
  const [a, setA] = useState(() => entwurf(data));
  // Beim Wiederkommen geht es dort weiter, wo noch etwas fehlt
  const [nr, setNr] = useState(() => {
    const start = entwurf(data);
    return Math.max(0, fragen(start).findIndex((f) => !beantwortet(f, start)));
  });
  const [atmen, setAtmen] = useState(true);
  const [busy, setBusy] = useState(false);
  const { fehler, speichern } = useSpeichern(keep);
  const ungespeichert = useRef(false);

  const folge = fragen(a);
  const frage = folge[nr];
  const letzte = nr === folge.length - 1;

  const aendern = (patch: Partial<RetroAntworten>) => {
    ungespeichert.current = true;
    setA({ ...a, ...patch });
  };
  const herz = (patch: Partial<RetroHerz>) => aendern({ herz: { ...a.herz, ...patch } });
  const sichern = () => {
    if (!ungespeichert.current) return;
    ungespeichert.current = false;
    void speichern(() => api.retroAntworten(runde.nr, a, false)).then((ok) => {
      if (!ok) ungespeichert.current = true;
    });
  };
  // iOS beendet die App im Hintergrund ohne Vorwarnung
  const beimVerstecken = useRef(sichern);
  beimVerstecken.current = sichern;
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) beimVerstecken.current();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, []);

  const weiter = async () => {
    if (!letzte) {
      sichern();
      setNr(nr + 1);
      return;
    }
    setBusy(true);
    const ok = await speichern(() => api.retroAntworten(runde.nr, a, true));
    setBusy(false);
    if (!ok) return;
    ungespeichert.current = false;
    onClose();
  };
  const schliessen = () => {
    sichern();
    onClose();
  };

  if (atmen)
    return (
      <Sheet label="Atemübung" className="rx-sheet" onClose={schliessen}>
        <Atmen zuege={6} onFertig={() => setAtmen(false)} />
      </Sheet>
    );

  // Das erste Danke steht immer da, auch leer
  const danke = a.danke.length ? a.danke : [{ was: "", zeigt: "" }];
  const inhalt: Record<typeof frage, () => ReactNode> = {
    naehe: () => (
      <>
        <h2>Wie nah fühlst du dich {du}?</h2>
        <Naehe wert={a.naehe} onChange={(naehe) => aendern({ naehe })} />
        <h3>Welche Wörter passen zu eurem Monat?</h3>
        <Chips label="Bis zu drei Wörter" alle={WORTE} gewaehlt={a.worte} max={3} onChange={(worte) => aendern({ worte })} />
        <p className="rx-tipp">Bis zu drei.</p>
        <Feld label="Was steckt dahinter?" frei value={a.dahinter} onChange={(dahinter) => aendern({ dahinter })} />
      </>
    ),
    danke: () => (
      <>
        <h2>Danke, {du}</h2>
        {danke.map((d, i) => {
          const setzen = (patch: Partial<typeof d>) => aendern({ danke: danke.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className="rx-danke">
              <Feld label={`Was hat ${du} getan, das dir gutgetan hat?`} value={d.was} onChange={(was) => setzen({ was })} />
              <Feld label={`Was zeigt dir das über ${du}?`} value={d.zeigt} onChange={(zeigt) => setzen({ zeigt })} />
              {i > 0 && (
                <button type="button" className="rx-leise" onClick={() => aendern({ danke: danke.filter((_, k) => k !== i) })}>
                  Dieses Danke entfernen
                </button>
              )}
            </div>
          );
        })}
        {danke.length < 3 && (
          <button type="button" className="rx-mehr" disabled={!beantwortet("danke", a)} onClick={() => aendern({ danke: [...danke, { was: "", zeigt: "" }] })}>
            <i className="bi bi-plus-lg" aria-hidden="true" /> Noch ein Danke
          </button>
        )}
      </>
    ),
    schoen: () => (
      <>
        <h2>Das war schön mit uns</h2>
        <Feld label={`Welchen Moment mit ${du} möchtest du nicht vergessen?`} value={a.moment} onChange={(moment) => aendern({ moment })} />
        <Feld label="Was habt ihr diesen Monat gut hinbekommen?" value={a.gelungen} onChange={(gelungen) => aendern({ gelungen })} />
      </>
    ),
    herz: () => (
      <>
        <h2>Was liegt dir auf dem Herzen?</h2>
        {!a.herz.nichts && <Feld label="Höchstens ein Thema. Um welche Situation geht es?" value={a.herz.situation} onChange={(situation) => herz({ situation })} />}
        <button type="button" className={`rx-nichts${a.herz.nichts ? " on" : ""}`} aria-pressed={a.herz.nichts} onClick={() => herz({ nichts: !a.herz.nichts })}>
          Diesmal liegt mir nichts auf dem Herzen.
        </button>
      </>
    ),
    fuehlen: () => (
      <>
        <h2>Ich fühle mich dabei …</h2>
        <Chips label="Gefühle" alle={GEFUEHLE} gewaehlt={a.herz.gefuehle} onChange={(gefuehle) => herz({ gefuehle })} />
        <h3>Ich brauche …</h3>
        <Feld label="Was würde dir helfen?" value={a.herz.brauche} onChange={(brauche) => herz({ brauche })} />
      </>
    ),
    blick: () => (
      <>
        <h2>Einmal von außen</h2>
        <Feld label="Wie würde jemand die Situation sehen, der euch beide mag?" value={a.herz.blick} onChange={(blick) => herz({ blick })} />
        <Feld label="Mein eigener Anteil daran ist …" frei value={a.herz.anteil} onChange={(anteil) => herz({ anteil })} />
      </>
    ),
    wunsch: () => (
      <>
        <h2>Mein Wunsch an {du}</h2>
        <Feld label="Womit würdest du mir im nächsten Monat zeigen, dass du mich liebst? Klein und konkret." value={a.wunsch} onChange={(wunsch) => aendern({ wunsch })} />
      </>
    ),
  };

  return (
    <Sheet label="Retro ausfüllen" className="rx-sheet" onClose={schliessen}>
      <Kopf schritt={SCHRITT[frage]} onZurueck={nr > 0 ? () => setNr(nr - 1) : undefined} />
      <div className="az-seite" key={frage}>
        {inhalt[frage]()}
        <div className="az-unten">
          <Fehler text={fehler} />
          <p className="rx-still">
            <i className="bi bi-lock" aria-hidden="true" /> {du} sieht das erst, wenn ihr beide fertig seid.
          </p>
          <button type="button" className="tb-knopf" disabled={busy || !beantwortet(frage, a)} onClick={() => void weiter()}>
            {letzte ? "Fertig" : "Weiter"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

// ---------- Gemeinsam durchgehen ----------

/** Moderation: wer gerade dran ist und was zu tun ist. */
function Karte({ wer, children }: { wer: string; children: ReactNode }) {
  return (
    <div className="rx-karte">
      <i className="bi bi-chat-heart" aria-hidden="true" />
      <span>
        <b>{wer}</b>
        {children}
      </span>
    </div>
  );
}

function Gespraech({ runde, data, api, keep, onClose }: { runde: RetroRunde; data: RetroData; api: TodoApi; keep: (data: RetroData) => void; onClose: () => void }) {
  const [alle] = useState(() => seiten(runde, data.frueher[0]));
  const [g, setG] = useState<RetroGespraech>(runde.gespraech);
  const [atmen, setAtmen] = useState(true);
  const [busy, setBusy] = useState(false);
  const { fehler, speichern } = useSpeichern(keep);
  const seite = alle[Math.min(g.seite, alle.length - 1)];
  const letzte = data.frueher[0];

  const setzen = (neu: RetroGespraech) => {
    setG(neu);
    void speichern(() => api.retroGespraech(runde.nr, neu, false));
  };
  const blatt = (richtung: 1 | -1) => setzen({ ...g, seite: blaettern(alle, g.seite, richtung, g.verschoben) });
  const weiter = () => blatt(1);
  const abschliessen = async () => {
    setBusy(true);
    const ok = await speichern(() => api.retroGespraech(runde.nr, g, true));
    setBusy(false);
    if (ok) onClose();
  };

  const namen = runde.personen.map((p) => p.name);
  const zusammen = beide(runde);

  let inhalt: ReactNode;
  let kopf = true;
  if (g.pause) {
    kopf = false;
    inhalt = <Pause bis={g.pause} onWeiter={() => setzen({ ...g, pause: 0 })} onSpaeter={() => (setzen({ ...g, pause: 0 }), onClose())} onWuensche={() => setzen(zuDenWuenschen(alle, g))} />;
  } else if (atmen) {
    kopf = false;
    inhalt = <Atmen zuege={6} onFertig={() => setAtmen(false)} />;
  } else if (seite.art === "atemzug" || seite.art === "ausatmen") {
    inhalt = <Atmen key={seite.art} zuege={1} onFertig={weiter} />;
  } else {
    inhalt = (
      <div className="az-seite" key={g.seite}>
        <Blatt seite={seite} runde={runde} letzte={letzte} namen={namen} zusammen={zusammen} g={g} setG={setG} wochen={data.wochen} />
        <div className="az-unten">
          <Moderation seite={seite} namen={namen} runde={runde} zusammen={zusammen} />
          <Fehler text={fehler} />
          {seite.art === "schluss" ? (
            <button type="button" className="tb-knopf" disabled={busy} onClick={() => void abschliessen()}>
              Retro abschließen
            </button>
          ) : (
            <button type="button" className="tb-knopf" disabled={(seite.art === "wunsch" && !g.wuensche[seite.wer]) || (seite.art === "schritt" && !g.schritte[seite.wer].trim())} onClick={weiter}>
              Weiter
            </button>
          )}
          {beimThema(seite) && (
            <button type="button" className="rx-leise" onClick={() => setzen({ ...g, pause: Date.now() + PAUSE_MINUTEN * 60_000 })}>
              Wir brauchen eine Pause
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <Sheet label="Retro gemeinsam" className="rx-sheet" onClose={onClose}>
      {kopf && <Kopf schritt={seite.schritt} onZurueck={g.seite > 0 ? () => blatt(-1) : undefined} />}
      {inhalt}
    </Sheet>
  );
}

/** Was groß auf der Seite steht. Beim Aufdecken immer nur eine Antwort, außer bei der Nähe. */
function Blatt({ seite, runde, letzte, namen, zusammen, g, setG, wochen }: { seite: Seite; runde: RetroRunde; letzte?: RetroFrueher; namen: string[]; zusammen: string; g: RetroGespraech; setG: (g: RetroGespraech) => void; wochen: number }) {
  const antworten = (wer: number) => runde.personen[wer].antworten as RetroAntworten;
  const liest = (wer: number) => <p className="rx-wer">{namen[wer]} liest vor</p>;
  switch (seite.art) {
    case "rueckblick":
      return (
        <>
          <h2>Was ist aus eurem Schritt und euren Wünschen geworden?</h2>
          {letzte && <Mitgenommen retro={letzte} />}
        </>
      );
    case "naehe":
      return (
        <>
          <h2>Wie geht es euch?</h2>
          {runde.personen.map((p, i) => (
            <div key={p.name} className="rx-person">
              <b>{p.name}</b> <span>{NAEHE[antworten(i).naehe - 1]}</span>
              <Naehe wert={antworten(i).naehe} />
              <p className="rx-dreiworte">{antworten(i).worte.join(", ")}</p>
              {antworten(i).dahinter && <p>{antworten(i).dahinter}</p>}
            </div>
          ))}
        </>
      );
    case "danke": {
      const d = antworten(seite.wer).danke[seite.nr];
      return (
        <>
          {liest(seite.wer)}
          <h2 className="rx-zitat">{d.was}</h2>
          <p className="rx-zu">{d.zeigt}</p>
        </>
      );
    }
    case "moment":
      return (
        <>
          {liest(seite.wer)}
          <h2 className="rx-zitat">{antworten(seite.wer).moment}</h2>
        </>
      );
    case "gelungen":
      return (
        <>
          <h2>Das habt ihr gut hinbekommen</h2>
          {namen.map((name, i) => (
            <div key={name} className="rx-person">
              <b>{name}</b>
              <p>{antworten(i).gelungen}</p>
            </div>
          ))}
        </>
      );
    case "leicht":
      return <h2>Was hat es euch diesen Monat leicht gemacht?</h2>;
    case "vorlesen": {
      const h = antworten(seite.wer).herz;
      return (
        <>
          {liest(seite.wer)}
          <h2 className="rx-zitat">{h.situation}</h2>
          <dl className="rx-liste">
            <div>
              <dt>Ich fühle mich dabei</dt>
              <dd>{h.gefuehle.join(", ")}</dd>
            </div>
            <div>
              <dt>Ich brauche</dt>
              <dd>{h.brauche}</dd>
            </div>
            <div>
              <dt>Jemand, der uns beide mag, sieht</dt>
              <dd>{h.blick}</dd>
            </div>
            {h.anteil && (
              <div>
                <dt>Mein Anteil</dt>
                <dd>{h.anteil}</dd>
              </div>
            )}
          </dl>
        </>
      );
    }
    case "gehoert":
      return (
        <>
          <p className="rx-wer">{namen[1 - seite.wer]} wiederholt</p>
          <h2 className="rx-zitat">„Ich habe gehört, dass du … Stimmt das so?“</h2>
        </>
      );
    case "ergaenzen":
      return (
        <>
          <p className="rx-wer">{namen[seite.wer]} ergänzt</p>
          <h2 className="rx-zitat">Was fehlt noch, damit es stimmt?</h2>
        </>
      );
    case "verstehen":
      return (
        <>
          <p className="rx-wer">{namen[1 - seite.wer]} sagt</p>
          <h2 className="rx-zitat">„Ich kann verstehen, dass …“</h2>
        </>
      );
    case "schritt":
      return (
        <>
          <p className="rx-wer">{zusammen}</p>
          <h2>Was ist ein kleiner Schritt, den ihr ausprobiert?</h2>
          <Feld label="Euer Schritt bis zum nächsten Mal" max={300} value={g.schritte[seite.wer]} onChange={(text) => setG({ ...g, schritte: g.schritte.map((s, i) => (i === seite.wer ? text : s)) })} />
        </>
      );
    case "wunsch":
      return (
        <>
          {liest(seite.wer)}
          <h2 className="rx-zitat">{antworten(seite.wer).wunsch}</h2>
          <h3>{namen[1 - seite.wer]}, wie ist das für dich?</h3>
          <div className="rx-worte" role="group" aria-label="Antwort auf den Wunsch">
            {WUNSCH.map((w) => (
              <button key={w.key} type="button" className={g.wuensche[seite.wer] === w.key ? "on" : ""} aria-pressed={g.wuensche[seite.wer] === w.key} onClick={() => setG({ ...g, wuensche: g.wuensche.map((x, i) => (i === seite.wer ? w.key : x)) })}>
                {w.text}
              </button>
            ))}
          </div>
        </>
      );
    case "mitnehmen":
      return (
        <>
          <h2>Das nehmt ihr mit</h2>
          <Mitgenommen retro={{ personen: runde.personen, gespraech: g }} />
        </>
      );
    case "gefuehl":
      return <h2 className="rx-zitat">„Ich gehe jetzt mit dem Gefühl …“</h2>;
    case "schluss":
      return (
        <>
          <h2>Schön, dass ihr euch Zeit füreinander genommen habt</h2>
          <p className="rx-zu">Die nächste Retro öffnet in {wochen === 1 ? "einer Woche" : `${wochen} Wochen`}.</p>
        </>
      );
    default:
      return null;
  }
}

function Moderation({ seite, namen, runde, zusammen }: { seite: Seite; namen: string[]; runde: RetroRunde; zusammen: string }) {
  switch (seite.art) {
    case "rueckblick":
      return <Karte wer={zusammen}>Erzählt einfach, ohne zu bewerten.</Karte>;
    case "naehe":
      return (
        <Karte wer={zusammen}>
          Was überrascht euch?
          {/* Ganz nah: näher geht nicht */}
          {runde.personen.some((p) => p.antworten?.naehe !== NAEHE.length) && " Was hätte es gebraucht, um eine Stufe näher zu sein?"}
        </Karte>
      );
    case "danke":
      return (
        <>
          <Karte wer={namen[seite.wer]}>Lies laut vor und schau {namen[1 - seite.wer]} dabei an.</Karte>
          <Karte wer={namen[1 - seite.wer]}>Nimm es an. Ein Danke genügt. Wie fühlt es sich an, das zu hören?</Karte>
        </>
      );
    case "moment":
      return <Karte wer={namen[seite.wer]}>Was hast du in diesem Moment gefühlt?</Karte>;
    case "gelungen":
      return <Karte wer={zusammen}>Wie bekommt ihr mehr davon?</Karte>;
    case "leicht":
      return <Karte wer={zusammen}>Heute liegt niemandem etwas auf dem Herzen. Erzählt euch, warum.</Karte>;
    case "vorlesen":
      return <Karte wer={namen[1 - seite.wer]}>Hör nur zu. Du musst nichts lösen.</Karte>;
    case "gehoert":
      return <Karte wer={namen[1 - seite.wer]}>Mit deinen Worten, ohne zu antworten.</Karte>;
    case "ergaenzen":
      return <Karte wer={namen[1 - seite.wer]}>Wiederhole, was dazukommt, bis {namen[seite.wer]} sagt: Ja, genau.</Karte>;
    case "verstehen":
      return <Karte wer={namen[1 - seite.wer]}>Verstehen heißt nicht zustimmen.</Karte>;
    case "wunsch":
      return <Karte wer={namen[1 - seite.wer]}>Antworte ehrlich. Alle drei Antworten sind in Ordnung.</Karte>;
    case "gefuehl":
      return <Karte wer={zusammen}>Beendet den Satz nacheinander, laut.</Karte>;
    default:
      return null;
  }
}

/** 20 Minuten Pause, getrennt voneinander. Danach entscheidet ihr, wie es weitergeht. */
function Pause({ bis, onWeiter, onSpaeter, onWuensche }: { bis: number; onWeiter: () => void; onSpaeter: () => void; onWuensche: () => void }) {
  const [jetzt, setJetzt] = useState(Date.now);
  const [atmen, setAtmen] = useState(false);
  const [vorbei, setVorbei] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setJetzt(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  if (atmen) return <Atmen zuege={6} onFertig={() => setAtmen(false)} />;
  if (vorbei || jetzt >= bis)
    return (
      <div className="az-seite">
        <h2>Wie möchtet ihr weitermachen?</h2>
        <div className="az-unten rx-wahl">
          <button type="button" className="tb-knopf" onClick={onWeiter}>
            Weitersprechen
          </button>
          <button type="button" className="rx-nichts" onClick={onSpaeter}>
            An einem anderen Tag
            <small>Die Retro bleibt offen, ihr macht genau hier weiter.</small>
          </button>
          <button type="button" className="rx-nichts" onClick={onWuensche}>
            Direkt zu den Wünschen
            <small>Das Thema liegt beim nächsten Mal wieder bereit.</small>
          </button>
        </div>
      </div>
    );
  return (
    <div className="az-seite">
      <p className="rx-wer" role="timer">
        {pauseText(bis, jetzt)}
      </p>
      <h2>Gut, dass ihr stoppt</h2>
      <p className="rx-zu">Geht für 20 Minuten auseinander. Mach etwas, das dir guttut. Überleg dir keine Gegenargumente.</p>
      <div className="az-unten">
        <button type="button" className="tb-knopf" onClick={() => setAtmen(true)}>
          Erst einmal atmen
        </button>
        <button type="button" className="rx-leise" onClick={() => setVorbei(true)}>
          Pause früher beenden
        </button>
      </div>
    </div>
  );
}
