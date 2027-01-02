import { useEffect, useRef, useState, type ReactNode } from "react";

import { errorText, type TodoApi } from "./api";
import { Sheet } from "./Gluecksmomente";
import { beantwortet, beide, blaettern, datumText, entwurf, fragen, GEFUEHLE, mitgenommen, NAEHE, PAUSE_MINUTEN, pauseText, SCHRITT, seiten, tagText, WORTE, WUNSCH, zuDenWuenschen, type Seite } from "./retro";
import { Ringe } from "./Ringe";
import type { TodoStore } from "./store";
import type { RetroAntworten, RetroData, RetroFrueher, RetroGespraech, RetroHerz, RetroRunde } from "./types";
import { feiern } from "../erfolg";
import "./tagebuch.css";
import "./auszeit.css";
import "./retro.css";

const CACHE = "retro";
const NO_NET = "Nicht gespeichert";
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
            <p>Das nehmt ihr mit:</p>
            <Mitgenommen retro={frueher[0]} />
          </>
        )}
        {runde && runde.bereit && (
          <>
            <h2>Ihr seid beide fertig</h2>
            <Fortschritt personen={runde.personen} />
            <button type="button" className="tb-knopf" onClick={() => setOffen("gespraech")}>
              {runde.gespraech.seite ? "Weitermachen" : "Zusammen starten"}
            </button>
          </>
        )}
        {runde && !runde.bereit && (
          <>
            <h2>{ich?.fertig ? "Du bist fertig" : "Zeit für eure Retro"}</h2>
            <Fortschritt personen={runde.personen} />
            <button type="button" className="tb-knopf" onClick={() => setOffen(ich?.fertig ? "meine" : "ausfuellen")}>
              {ich?.fertig ? "Meine Antworten" : ich?.antworten ? "Weitermachen" : "Ausfüllen"}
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

/** Wer schon ausgefüllt hat: je Person leuchtet ein Ring. */
function Fortschritt({ personen }: { personen: RetroRunde["personen"] }) {
  return (
    <div className="rx-fertig" role="img" aria-label={personen.map((p) => `${p.name} ${p.fertig ? "ist fertig" : "füllt noch aus"}`).join(", ")}>
      <Ringe links={!!personen[0]?.fertig} rechts={!!personen[1]?.fertig} />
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
  { text: "Ein", ms: 3000, groesse: 1 },
  { text: "Aus", ms: 4000, groesse: 0.55 },
];

/** Leuchtender Kreis im Atemtakt. Dreimal dauert gut 20 Sekunden. */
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
    const timer = setTimeout(() => setTakt(takt + 1), takt < 0 ? 1000 : PHASEN[takt % PHASEN.length].ms);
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
        <p>Durch die Nase ein, lang durch den Mund aus.</p>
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
        <Atmen zuege={3} onFertig={() => setAtmen(false)} />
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

/** Eine Seite, eine Sache: klein, worum es geht, groß der Inhalt, leise die Frage dazu. */
function Gross({ oben, text, unten, children }: { oben?: string; text: string; unten?: string; children?: ReactNode }) {
  return (
    <div className="rx-gross">
      {oben && <p className="rx-oben">{oben}</p>}
      <h2 className={text.length > 110 ? "lang" : undefined}>{text}</h2>
      {children}
      {unten && <p className="rx-unten">{unten}</p>}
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
    if (ok) feiern("ringe", "Retro Romantico", "Geschafft", onClose);
  };

  let inhalt: ReactNode;
  let kopf = true;
  if (g.pause) {
    kopf = false;
    inhalt = <Pause bis={g.pause} onWeiter={() => setzen({ ...g, pause: 0 })} onSpaeter={() => (setzen({ ...g, pause: 0 }), onClose())} onWuensche={() => setzen(zuDenWuenschen(alle, g))} />;
  } else if (atmen) {
    kopf = false;
    inhalt = <Atmen zuege={3} onFertig={() => setAtmen(false)} />;
  } else if (seite.art === "atemzug") {
    inhalt = <Atmen key="atemzug" zuege={1} onFertig={weiter} />;
  } else {
    inhalt = (
      <div className="az-seite" key={g.seite}>
        <Blatt seite={seite} runde={runde} g={g} setG={setG} wochen={data.wochen} />
        <div className="az-unten">
          <Fehler text={fehler} />
          {seite.art === "schluss" ? (
            <button type="button" className="tb-knopf" disabled={busy} onClick={() => void abschliessen()}>
              Retro abschließen
            </button>
          ) : (
            <button type="button" className="tb-knopf" disabled={(seite.art === "antwort" && !g.wuensche[seite.wer]) || (seite.art === "vorsatz" && !g.schritte[seite.wer].trim())} onClick={weiter}>
              Weiter
            </button>
          )}
          {seite.thema !== undefined && (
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

function Blatt({ seite, runde, g, setG, wochen }: { seite: Seite; runde: RetroRunde; g: RetroGespraech; setG: (g: RetroGespraech) => void; wochen: number }) {
  switch (seite.art) {
    case "titel":
      return (
        <div className="rx-gross rx-titel">
          <p className="rx-oben">{g.seite ? "Jetzt kommt" : "Zuerst"}</p>
          <h2>{seite.text}</h2>
        </div>
      );
    case "text":
      return <Gross oben={seite.oben} text={seite.text} unten={seite.unten} />;
    case "naehe": {
      const { name, antworten } = runde.personen[seite.wer];
      const wert = (antworten as RetroAntworten).naehe;
      return (
        // Ganz nah: näher geht nicht
        <Gross oben={`So nah fühlt sich ${name}`} text={NAEHE[wert - 1]} unten={wert < NAEHE.length ? "Was hätte es gebraucht, um eine Stufe näher zu sein?" : undefined}>
          <Naehe wert={wert} />
        </Gross>
      );
    }
    case "vorsatz":
      return (
        <Gross oben={beide(runde)} text="Was nehmt ihr euch vor?">
          <div className="rx-feld">
            <textarea aria-label="Euer Vorsatz" rows={3} maxLength={300} value={g.schritte[seite.wer]} onChange={(e) => setG({ ...g, schritte: g.schritte.map((s, i) => (i === seite.wer ? e.target.value : s)) })} />
          </div>
        </Gross>
      );
    case "antwort":
      return (
        <Gross oben={`${runde.personen[1 - seite.wer].name} antwortet`} text="Wie ist das für dich?">
          <div className="rx-worte" role="group" aria-label="Antwort auf den Wunsch">
            {WUNSCH.map((w) => (
              <button key={w.key} type="button" className={g.wuensche[seite.wer] === w.key ? "on" : ""} aria-pressed={g.wuensche[seite.wer] === w.key} onClick={() => setG({ ...g, wuensche: g.wuensche.map((x, i) => (i === seite.wer ? w.key : x)) })}>
                {w.text}
              </button>
            ))}
          </div>
        </Gross>
      );
    case "schluss":
      return <Gross oben="Geschafft" text="Schön, dass ihr euch Zeit genommen habt." unten={`Die nächste Retro öffnet in ${wochen === 1 ? "einer Woche" : `${wochen}\u00a0Wochen`}.`} />;
    case "atemzug":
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
  if (atmen) return <Atmen zuege={3} onFertig={() => setAtmen(false)} />;
  if (vorbei || jetzt >= bis)
    return (
      <div className="az-seite">
        <Gross oben="Pause vorbei" text="Wie möchtet ihr weitermachen?">
          <div className="rx-wahl">
            <button type="button" className="rx-nichts" onClick={onSpaeter}>
              An einem anderen Tag
              <small>Ihr macht genau hier weiter.</small>
            </button>
            <button type="button" className="rx-nichts" onClick={onWuensche}>
              Direkt zu den Wünschen
              <small>Das Thema liegt nächstes Mal bereit.</small>
            </button>
          </div>
        </Gross>
        <div className="az-unten">
          <button type="button" className="tb-knopf" onClick={onWeiter}>
            Weitersprechen
          </button>
        </div>
      </div>
    );
  return (
    <div className="az-seite">
      <Gross oben={pauseText(bis, jetzt)} text="Gut, dass ihr stoppt." unten="Geht kurz auseinander und macht etwas, das euch guttut." />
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
