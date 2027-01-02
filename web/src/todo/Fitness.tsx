import Sortable from "sortablejs";
import { useEffect, useRef, useState } from "react";

import { errorText, type TodoApi } from "./api";
import { Dialog, Formular } from "./dialogs";
import { allesFertig, beginnen, bestwerte, gemacht, KG_SCHRITT, kgText, leseZahl, linie, PAUSE_STANDARD, satzFertig, satzOeffnen, seitAnfang, setzeWerte, tagText, uebungFertig, uhr, verlaeufe, zuletzt, type FitnessData, type Lauf, type Satz, type Uebung, type Verlauf } from "./fitness";
import type { TodoStore } from "./store";
import { feiern } from "../erfolg";
import { EmptyState, PageHead, useWakeLock } from "../ui";
import "./fitness.css";

const CACHE = "fitness";
const LAUF = "fitnessLauf";
const PAUSE = "fitnessPause";
const NO_NET = "Nicht gespeichert";

const wdhListe = (saetze: Satz[]) => saetze.map((s) => s.wdh).join(" ");
/** „60 kg · 12 12 11“, bei wechselndem Gewicht jeder Satz einzeln. */
function saetzeText(saetze: Satz[]): string {
  const kg = saetze[0].kg;
  if (saetze.some((s) => s.kg !== kg)) return saetze.map((s) => `${kgText(s.kg)}×${s.wdh}`).join("  ");
  return kg ? `${kgText(kg)} kg · ${wdhListe(saetze)}` : `${wdhListe(saetze)} Wdh.`;
}

/** Fitness: Plan vom Trainer, Training Satz für Satz und die Leistung je Übung. Jedes Konto hat seinen eigenen Stand. */
export function Fitness({ api, store }: { api: TodoApi; store: TodoStore }) {
  const [data, setData] = useState<FitnessData | null>(() => store.cached<FitnessData>(CACHE));
  const [lauf, setLauf] = useState<Lauf | null>(() => store.cached<Lauf>(LAUF));
  const [tab, setTab] = useState<"plan" | "leistung">("plan");
  const [edit, setEdit] = useState<Uebung | null>(null);
  const [offen, setOffen] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const keep = (next: FitnessData) => {
    setData(next);
    store.remember(CACHE, next);
    setMessage("");
  };
  const merke = (next: Lauf | null) => {
    setLauf(next);
    store.remember(LAUF, next);
  };
  useEffect(() => {
    api
      .fitness()
      .then(keep)
      .catch(() => setMessage("Fitness nicht erreichbar."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!data) return <div className="empty">{message || "Wird geladen …"}</div>;

  if (lauf)
    return (
      <TrainingSeite
        lauf={lauf}
        data={data}
        store={store}
        onLauf={merke}
        onSpeichern={async () => {
          const neu = await api.saveTraining(lauf.start, gemacht(lauf));
          const n = bestwerte(neu, lauf.start);
          feiern("kurve", "Stark", n ? (n === 1 ? "1 neuer Bestwert" : `${n} neue Bestwerte`) : "Training geschafft");
          keep(neu);
          merke(null);
          // Das Wochen-To-do ist jetzt abgehakt
          void store.load();
        }}
      />
    );

  const speicherePlan = async (uebungen: Uebung[]) => {
    const neu = await api.saveFitnessPlan(uebungen);
    keep(neu);
    void store.load();
  };
  const sortiere = (ids: string[]) => {
    const uebungen = ids.flatMap((id) => data.uebungen.filter((u) => u.id === id));
    keep({ ...data, uebungen });
    speicherePlan(uebungen).catch((e: unknown) => {
      keep(data);
      setMessage(errorText(e, NO_NET));
    });
  };
  const verlauf = verlaeufe(data);
  const detail = verlauf.find((v) => v.id === offen);
  const n = data.trainings.length;

  return (
    <section className="fit">
      <PageHead title="Fitness" meta={n > 0 && (n === 1 ? "1 Training" : `${n} Trainings`)} />
      <div className="seg seg-small" role="tablist" aria-label="Fitness">
        {(["plan", "leistung"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t === "plan" ? "Plan" : "Leistung"}
          </button>
        ))}
      </div>
      {message && (
        <p className="small muted" role="alert">
          {message}
        </p>
      )}
      {tab === "plan" && (
        <>
          <button type="button" className="quick" onClick={() => setEdit({ id: crypto.randomUUID(), name: "", einstellung: "", saetze: 3, wdh: 12, kg: 20 })}>
            <i className="bi bi-plus-lg" />
            <span>Neue Übung</span>
          </button>
          <PlanListe uebungen={data.uebungen} onEdit={setEdit} onSort={sortiere} />
          {data.uebungen.length > 0 && (
            <button type="button" className="btn primary wide fit-los" onClick={() => merke(beginnen(data.uebungen, new Date()))}>
              Training starten
            </button>
          )}
        </>
      )}
      {tab === "leistung" &&
        (verlauf.length ? (
          verlauf.map((v) => (
            <button key={v.id} type="button" className="gift-row fit-lz" onClick={() => setOffen(v.id)}>
              <span className="gift-title">{v.name}</span>
              <Kurve v={v} />
              <span className="fit-wert">
                {kgText(v.punkte[v.punkte.length - 1].wert)} {v.einheit}
                <small>{seitAnfang(v)}</small>
              </span>
            </button>
          ))
        ) : (
          <EmptyState icon="bi-graph-up" title="Noch kein Training" />
        ))}

      {edit && (
        <UebungForm
          uebung={edit}
          neu={!data.uebungen.some((u) => u.id === edit.id)}
          onClose={() => setEdit(null)}
          onSave={async (u) => {
            const drin = data.uebungen.some((o) => o.id === u.id);
            await speicherePlan(drin ? data.uebungen.map((o) => (o.id === u.id ? u : o)) : [...data.uebungen, u]);
            setEdit(null);
          }}
          onDelete={async () => {
            await speicherePlan(data.uebungen.filter((o) => o.id !== edit.id));
            setEdit(null);
          }}
        />
      )}
      {detail && (
        <Detail
          v={detail}
          onClose={() => setOffen(null)}
          onDelete={async (start) => keep(await api.deleteTraining(start))}
        />
      )}
    </section>
  );
}

function PlanListe({ uebungen, onEdit, onSort }: { uebungen: Uebung[]; onEdit: (u: Uebung) => void; onSort: (ids: string[]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const sort = useRef(onSort);
  useEffect(() => {
    sort.current = onSort;
  });
  useEffect(() => {
    if (!ref.current) return;
    const s = Sortable.create(ref.current, {
      animation: 150,
      handle: ".fit-griff",
      onEnd: ({ item, from, oldIndex, newIndex }) => {
        if (oldIndex === newIndex) return;
        const ids = [...from.children].map((el) => (el as HTMLElement).dataset.id ?? "");
        // DOM zurücksetzen, React zeichnet die neue Reihenfolge selbst
        item.remove();
        from.insertBefore(item, from.children[oldIndex ?? 0] ?? null);
        sort.current(ids);
      },
    });
    return () => s.destroy();
  }, []);
  return (
    <div ref={ref}>
      {uebungen.map((u) => (
        <div key={u.id} data-id={u.id} className="gift-row fit-plan">
          <button type="button" className="gift-main" onClick={() => onEdit(u)}>
            <span className="gift-title">{u.name}</span>
            <span className="gift-sub">{[u.einstellung, `${u.saetze} × ${u.wdh}`].filter(Boolean).join(" · ")}</span>
          </button>
          {u.kg > 0 && <b>{kgText(u.kg)} kg</b>}
          <i className="bi bi-grip-vertical fit-griff" />
        </div>
      ))}
    </div>
  );
}

/** Zahl mit − und +, antippen zum Tippen. Ungültiges springt beim Verlassen zurück. */
function Zaehler({ label, wert, schritt = 1, min = 1, onWert }: { label: string; wert: number; schritt?: number; min?: number; onWert: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <>
      <button type="button" aria-label={`${label} weniger`} disabled={wert <= min} onClick={() => onWert(Math.max(min, wert - schritt))}>
        <i className="bi bi-dash-lg" />
      </button>
      <input
        aria-label={label}
        inputMode="decimal"
        enterKeyHint="done"
        value={text ?? kgText(wert)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          const n = leseZahl(e.target.value);
          if (n !== null && n >= min && (schritt !== 1 || Number.isInteger(n))) onWert(n);
        }}
        onBlur={() => setText(null)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          e.currentTarget.blur();
        }}
      />
      <button type="button" aria-label={`${label} mehr`} disabled={wert + schritt > 999} onClick={() => onWert(wert + schritt)}>
        <i className="bi bi-plus-lg" />
      </button>
    </>
  );
}

function UebungForm({ uebung, neu, onSave, onDelete, onClose }: { uebung: Uebung; neu: boolean; onSave: (u: Uebung) => Promise<void>; onDelete: () => Promise<void>; onClose: () => void }) {
  const [u, setU] = useState(uebung);
  const zeile = (label: string, feld: "saetze" | "wdh" | "kg", schritt?: number, min?: number) => (
    <div className="fit-zeile">
      <span>{label}</span>
      <Zaehler label={label} wert={u[feld]} schritt={schritt} min={min} onWert={(n) => setU({ ...u, [feld]: n })} />
    </div>
  );
  return (
    <Formular title={neu ? "Neue Übung" : uebung.name} frage={`${uebung.name} aus dem Plan löschen?`} gesperrt={!u.name.trim() || u.saetze > 10} onSave={() => onSave({ ...u, name: u.name.trim() })} onDelete={neu ? undefined : onDelete} onClose={onClose}>
      <label className="field">
        <span>Übung</span>
        <input value={u.name} required maxLength={60} placeholder="Beinpresse" onChange={(e) => setU({ ...u, name: e.target.value })} />
      </label>
      <label className="field">
        <span>Einstellung am Gerät</span>
        <input value={u.einstellung} maxLength={60} placeholder="Sitz 4" onChange={(e) => setU({ ...u, einstellung: e.target.value })} />
      </label>
      <div className="panel fit-zahlen">
        {zeile("Sätze", "saetze")}
        {zeile("Wiederholungen", "wdh")}
        {zeile("Gewicht in kg", "kg", KG_SCHRITT, 0)}
      </div>
    </Formular>
  );
}

/** Sekunden bis zum Ende der Pause, tickt selbst. */
function useRest(bis: number | null): number {
  const [jetzt, setJetzt] = useState(() => Date.now());
  useEffect(() => {
    if (bis === null) return;
    setJetzt(Date.now());
    const t = setInterval(() => setJetzt(Date.now()), 250);
    return () => clearInterval(t);
  }, [bis]);
  return bis === null ? 0 : Math.max(0, Math.ceil((bis - jetzt) / 1000));
}

function TrainingSeite({ lauf, data, store, onLauf, onSpeichern }: { lauf: Lauf; data: FitnessData; store: TodoStore; onLauf: (l: Lauf | null) => void; onSpeichern: () => Promise<void> }) {
  useWakeLock();
  const [pause, setPause] = useState(() => store.cached<number>(PAUSE) ?? PAUSE_STANDARD);
  const [beenden, setBeenden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rest = useRest(lauf.pauseBis);
  const u = lauf.uebungen[lauf.aktuell];
  const fertig = allesFertig(lauf);
  const kopf = <PageHead title="Training" meta={`${lauf.uebungen.filter(uebungFertig).length} von ${lauf.uebungen.length}`} />;

  if (fertig || beenden) {
    const saetze = gemacht(lauf);
    return (
      <section className="fit">
        {kopf}
        {saetze.map((g) => (
          <div key={g.id} className="gift-row fit-plan">
            <span className="gift-main">
              <span className="gift-title">{g.name}</span>
              <span className="gift-sub">{saetzeText(g.saetze)}</span>
            </span>
          </div>
        ))}
        {error && (
          <p className="small" role="alert">
            {error}
          </p>
        )}
        {saetze.length > 0 && (
          <button
            type="button"
            className="btn primary wide fit-los"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError("");
              onSpeichern().catch((e: unknown) => {
                setError(errorText(e, "Nicht gespeichert, bleibt auf diesem Gerät"));
                setBusy(false);
              });
            }}
          >
            Training speichern
          </button>
        )}
        <div className="fit-fuss">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setBeenden(false);
              if (fertig) onLauf(satzOeffnen(lauf, u.fertig.length - 1));
            }}
          >
            {fertig ? "Letzter Satz zurück" : "Weiter trainieren"}
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={() => {
              if (!saetze.length || window.confirm("Training verwerfen?")) onLauf(null);
            }}
          >
            Verwerfen
          </button>
        </div>
      </section>
    );
  }

  const letzte = zuletzt(data, u.id);
  const mehr = letzte && u.fertig.length === 0 ? u.kg - letzte[letzte.length - 1].kg : 0;
  const inPause = lauf.pauseBis !== null;
  const stellePause = (sekunden: number) => {
    const neu = Math.min(600, Math.max(15, pause + sekunden));
    setPause(neu);
    store.remember(PAUSE, neu);
    if (lauf.pauseBis !== null) onLauf({ ...lauf, pauseBis: lauf.pauseBis + (neu - pause) * 1000 });
  };

  return (
    <section className="fit fit-lauf">
      {kopf}
      <div className="fit-balken">
        {lauf.uebungen.map((o, i) => (
          <button key={o.id} type="button" className={uebungFertig(o) ? "voll" : ""} aria-label={o.name} aria-current={i === lauf.aktuell} onClick={() => onLauf({ ...lauf, aktuell: i, pauseBis: null })}>
            <i />
          </button>
        ))}
      </div>
      <h2>{u.name}</h2>
      <p>{inPause ? `Gleich Satz ${u.fertig.length + 1} von ${u.saetze}${u.fertig.length || !u.einstellung ? "" : ` · ${u.einstellung}`}` : [u.einstellung, letzte && `zuletzt ${saetzeText(letzte)}`].filter(Boolean).join(" · ") || "Zum ersten Mal"}</p>
      {inPause ? (
        <>
          <div className={`fit-uhr${rest ? "" : " los"}`} role="timer" style={{ ["--anteil" as string]: `${Math.min(100, (rest / pause) * 100)}%` }}>
            <b>{rest ? uhr(rest) : "Los"}</b>
            <span>{rest ? "Pause" : "Pause vorbei"}</span>
          </div>
          <div className="fit-pause">
            <button type="button" className="btn" onClick={() => stellePause(-15)}>
              −15 s
            </button>
            <button type="button" className="btn" onClick={() => stellePause(15)}>
              +15 s
            </button>
          </div>
        </>
      ) : uebungFertig(u) ? null : (
        <>
          <div className="fit-wahl">
            <Zaehler key={`kg${u.id}`} label="Gewicht" wert={u.kg} schritt={KG_SCHRITT} min={0} onWert={(kg) => onLauf(setzeWerte(lauf, { kg }))} />
            <span>kg {mehr > 0 && <em>+{kgText(mehr)}</em>}</span>
          </div>
          <div className="fit-wahl">
            <Zaehler key={`wdh${u.id}`} label="Wiederholungen" wert={u.wdh} onWert={(wdh) => onLauf(setzeWerte(lauf, { wdh }))} />
            <span>Wiederholungen</span>
          </div>
        </>
      )}
      <div className="fit-saetze">
        {Array.from({ length: u.saetze }, (_, i) => {
          const s = u.fertig[i];
          return (
            <button key={i} type="button" className={s ? "voll" : i === u.fertig.length ? "dran" : ""} disabled={!s} aria-label={s ? `Satz ${i + 1} ändern` : undefined} onClick={() => onLauf(satzOeffnen(lauf, i))}>
              <b>{s ? s.wdh : "–"}</b>
              Satz {i + 1}
            </button>
          );
        })}
      </div>
      <div className="fit-unten">
        {(inPause || !uebungFertig(u)) && (
          <button type="button" className="btn primary wide" onClick={() => onLauf(inPause ? { ...lauf, pauseBis: null } : satzFertig(lauf, Date.now(), pause))}>
            {inPause ? "Weiter" : "Satz fertig"}
          </button>
        )}
        <button type="button" className="fit-ende" onClick={() => setBeenden(true)}>
          Beenden
        </button>
      </div>
    </section>
  );
}

/** Kleine Kurve in der Liste, der letzte Wert steht daneben. */
function Kurve({ v }: { v: Verlauf }) {
  const p = linie(v.punkte.map((o) => o.wert), 104, 40, 6);
  const [x, y] = p[p.length - 1];
  return (
    <svg className="fit-kurve" width="104" height="40" aria-hidden="true">
      <polyline points={p.join(" ")} />
      <circle cx={x} cy={y} r="4.5" />
    </svg>
  );
}

const BREITE = 340;
const HOEHE = 190;

function Detail({ v, onDelete, onClose }: { v: Verlauf; onDelete: (start: string) => Promise<void>; onClose: () => void }) {
  const [error, setError] = useState("");
  const jahr = new Date().getFullYear();
  const werte = v.punkte.map((p) => p.wert);
  const punkte = linie(werte, BREITE - 44, HOEHE - 24, 10).map(([x, y]) => [x + 44, y] as const);
  const letzter = werte[werte.length - 1];
  const beste = Math.max(...werte);
  const diff = seitAnfang(v);
  const grenzen = beste === Math.min(...werte) ? [beste] : [beste, Math.min(...werte)];
  return (
    <Dialog title={v.name} onClose={onClose}>
      <div className="panel fit-gross">
        <b>
          {kgText(letzter)} {v.einheit}
        </b>
        {werte.length > 1 && letzter === beste && letzter > werte[0] && <em>Bestwert</em>}
        {diff && <p>{diff} seit dem Anfang</p>}
        <svg className="fit-kurve" viewBox={`0 0 ${BREITE} ${HOEHE}`} role="img" aria-label={`Verlauf ${v.name}, die Werte stehen darunter`}>
          {grenzen.map((w) => {
            const y = punkte[werte.indexOf(w)][1];
            return (
              <g key={w}>
                <line x1="44" x2={BREITE} y1={y} y2={y} />
                <text x="0" y={y + 4}>
                  {kgText(w)}
                </text>
              </g>
            );
          })}
          <polyline points={punkte.join(" ")} />
          {punkte.map(([x, y], i) => (
            <circle key={v.punkte[i].start} cx={x} cy={y} r="4.5" />
          ))}
          {werte.length > 1 && (
            <text x="44" y={HOEHE - 2}>
              {tagText(v.punkte[0].start, jahr)}
            </text>
          )}
          <text x={BREITE} y={HOEHE - 2} textAnchor="end">
            {tagText(v.punkte[werte.length - 1].start, jahr)}
          </text>
        </svg>
      </div>
      {error && (
        <p className="small" role="alert">
          {error}
        </p>
      )}
      <ul className="fit-tage">
        {[...v.punkte].reverse().map((p) => (
          <li key={p.start}>
            <span>{tagText(p.start, jahr)}</span>
            {saetzeText(p.saetze)}
            <button
              type="button"
              className="icon-btn"
              aria-label={`Training vom ${tagText(p.start, jahr)} löschen`}
              onClick={() => {
                if (!window.confirm(`Das ganze Training vom ${tagText(p.start, jahr)} löschen, mit allen Übungen?`)) return;
                onDelete(p.start).catch((e: unknown) => setError(errorText(e, "Nicht gelöscht")));
              }}
            >
              <i className="bi bi-trash" />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
