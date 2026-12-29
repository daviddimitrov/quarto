import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";

import { AbendZeile } from "./AbendZeile";
import { errorText, type TodoApi } from "./api";
import { Sheet } from "./Gluecksmomente";
import { Himmel } from "./Himmel";
import { deadlineKind, isWork, parseQuick } from "./logic";
import { chosen, countText, evergreenIds, groups, minutesOf, nachTageszeit, planDay, planText, platzText, uhr, type Plan, type Termine } from "./morgen";
import type { TodoStore } from "./store";
import type { Task } from "./types";
import { ARTEN, wetterAm, type Art, type Ort, type Teil, type Wetter } from "./wetter";
import { daysUntil, shortDays } from "./dates";
import "./morgen.css";

const NO_NET = "Nicht gespeichert, bitte noch einmal versuchen.";

/** To-do ganz unten in Heute. Öffnet die Planung. */
export function PlanCard({ plan, onOpen }: { plan: Plan; onOpen: () => void }) {
  return (
    <AbendZeile art="morgen" name="Morgen planen" text={`${planDay(plan)}: ${planText(chosen(plan, plan.drin))}`} onOpen={onOpen} />
  );
}

/** Sternenhimmel mit Horizont, dahinter die Ansprache. */
function Sky({ hello, title, art }: { hello: string; title: string; art?: Art }) {
  return (
    <header className="mp-sky">
      <svg aria-hidden="true">
        <pattern id="mp-stars" width="393" height="200" patternUnits="userSpaceOnUse">
          {Array.from({ length: 46 }, (_, i) => (
            <circle key={i} cx={(i * 83) % 393} cy={(i * 47) % 200} r={0.6 + (i % 3) * 0.4} fill="#fff" opacity={0.25 + (i % 5) * 0.13} />
          ))}
        </pattern>
        <rect width="100%" height="100%" fill="url(#mp-stars)" />
      </svg>
      {art && <Himmel art={art} />}
      <span className="mp-horizon" />
      <p>{hello}</p>
      <h2>{title}</h2>
    </header>
  );
}

const icon = (t: Task) => (isWork(t) ? "bi-briefcase" : t.evergreen || t.spontan ? "bi-stars" : t.longTerm ? "bi-pin-angle" : "bi-arrow-repeat");

function Head({ title, count }: { title: string; count?: number }) {
  return (
    <h3 className="section-head">
      <span>{title}</span>
      <span className="mono muted">{count}</span>
      <span className="rule" />
    </h3>
  );
}

function Group({ title, tasks, onAdd }: { title: string; tasks: Task[]; onAdd: (id: string) => void }) {
  if (!tasks.length) return null;
  return (
    <section>
      <Head title={title} count={tasks.length} />
      {tasks.map((t) => {
        const due = t.deadline || (t.spontan && t.dueDate) || null;
        const days = due ? daysUntil(due) : 0;
        return (
          <button key={t.id} type="button" className={`mp-row${isWork(t) ? " work" : ""}`} aria-label={`${t.name} dazuholen`} onClick={() => onAdd(String(t.id))}>
            <span className="mp-name">{t.name}</span>
            {due && <span className={`chip mono${{ chip: "", "chip-hot": " hot", "chip-late": " late" }[deadlineKind(days) as string] ?? ""}`}>{shortDays(days)}</span>}
            {!isWork(t) && t.duration ? <span className="mp-min mono">{t.duration}m</span> : null}
            <span className="mp-plus">
              <i className="bi bi-plus-lg" />
            </span>
          </button>
        );
      })}
    </section>
  );
}

/** Wetter von morgen: morgens, mittags, abends mit Grad und Regenwahrscheinlichkeit. */
function Tageszeiten({ teile }: { teile: Teil[] }) {
  return (
    <section>
      <Head title="Wetter" />
      <ul className="mp-teile">
        {teile.map((t) => (
          <li key={t.name}>
            <small>{t.name}</small>
            <i className={`bi ${ARTEN[t.art][1]}`} role="img" aria-label={ARTEN[t.art][0]} />
            <b>{t.grad}°</b>
            <span>
              <i className="bi bi-droplet" role="img" aria-label="Niederschlag" />
              {t.prozent} %
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Google-Termine, nur zum Ansehen. Ohne Termine steht hier nichts. */
function TerminListe({ daten }: { daten: Termine | null }) {
  if (!daten || (!daten.termine.length && !daten.fehler)) return null;
  return (
    <section>
      <Head title="Termine" count={daten.termine.length || undefined} />
      <ul className="mp-list mp-termine">
        {daten.termine.map((t, i) => (
          <li key={i}>
            {t.von && <b className="mono">{uhr(t.von)}</b>}
            <span className="mp-name">
              {t.name}
              {t.wer && <small>{t.wer}</small>}
            </span>
            <span className="mono muted">{t.bis ? `bis ${uhr(t.bis)}` : "ganztägig"}</span>
          </li>
        ))}
      </ul>
      {daten.fehler && <p className="mp-termin-fehler">{daten.termine.length ? "Ein Kalender ist" : "Kalender"} gerade nicht erreichbar.</p>}
    </section>
  );
}

/** Den nächsten Tag zusammenstellen: oben Neues, dann die Tageskarte, darunter alles zum Dazuholen. */
export function PlanSheet({ plan, api, store, name, ort, onClose }: { plan: Plan; api: TodoApi; store: TodoStore; name: string; ort?: Ort | null; onClose: () => void }) {
  // Bis zum ersten Tipp gilt der Vorschlag der API, danach die eigene Auswahl
  const [own, setOwn] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // Der Fehler steht dort, wo getippt wurde: „Fertig“ ist am Seitenende, das Eingabefeld ganz oben
  const [error, setError] = useState<{ text: string; at: "add" | "save" } | null>(null);
  const [finished, setFinished] = useState(false);
  const [wetter, setWetter] = useState<Wetter | null>(null);
  const [termine, setTermine] = useState<Termine | null>(null);
  const drin = own ?? plan.drin;
  const tasks = chosen(plan, drin);
  const rest = groups(plan, drin);
  const minutes = minutesOf(tasks);
  const day = planDay(plan);
  const card = useRef<HTMLDivElement>(null);
  const height = useRef<number | null>(null);

  // Ohne Ort oder Verbindung fehlt das Wetter einfach
  useEffect(() => {
    if (ort) wetterAm(ort, plan.datum).then(setWetter, () => setWetter(null));
  }, [ort, plan.datum]);

  useEffect(() => {
    api.termine().then(setTermine, () => setTermine({ termine: [], fehler: true }));
  }, [api]);

  // Beim Dazuholen wächst die Karte oben: mitscrollen, damit die Liste unter dem Finger stehen bleibt
  useLayoutEffect(() => {
    if (height.current === null || !card.current) return;
    card.current.closest("dialog")?.scrollBy(0, card.current.offsetHeight - height.current);
    height.current = null;
  }, [drin]);

  /** Mehrere IDs nur bei Evergreens: raus gehen alle, rein nur die erste. */
  const toggle = (id: string, below = true, ids = [id]) => {
    if (below) height.current = card.current?.offsetHeight ?? null;
    setOwn(ids.some((i) => drin.includes(i)) ? drin.filter((d) => !ids.includes(d)) : [...drin, id]);
  };

  const attempt = async (at: "add" | "save", run: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (e) {
      setError({ text: errorText(e, NO_NET), at });
    }
    setBusy(false);
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const entries = parseQuick(text);
    if (!entries.length || busy) return;
    void attempt("add", async () => {
      const made: string[] = [];
      for (const entry of entries) made.push(String((await api.createTask({ ...entry, longTerm: true, spontan: false })).task.id));
      setOwn([...drin, ...made]);
      setText("");
      const next = await api.plan();
      store.setPlan(next);
      if (made.some((id) => !next.aufgaben.some((t) => String(t.id) === id))) setError({ text: `Arbeit steht am ${day} nicht an und liegt jetzt unter Planen.`, at: "add" });
      void store.load();
    });
  };

  const save = () =>
    void attempt("save", async () => {
      store.setPlan(await api.savePlan(plan.datum, drin));
      setFinished(true);
      card.current?.closest("dialog")?.scrollTo(0, 0);
      void store.load();
    });

  const zeile = (t: Task, removable: boolean) => (
    <li key={t.id} className={isWork(t) ? "work" : ""}>
      <i className={`bi ${icon(t)}`} />
      <span className="mp-name">{t.name}</span>
      {!isWork(t) && t.duration ? <span className="mono muted">{t.duration}m</span> : null}
      {removable && (
        <button type="button" aria-label={`${t.name} rausnehmen`} onClick={() => toggle(String(t.id), false)}>
          <i className="bi bi-x-lg" />
        </button>
      )}
    </li>
  );

  const list = (removable: boolean) =>
    nachTageszeit(tasks).map(([titel, gruppe]) => (
      <section key={titel} className="mp-tageszeit">
        <Head title={titel} count={gruppe.length} />
        <ul className="mp-list">{gruppe.map((t) => zeile(t, removable))}</ul>
      </section>
    ));

  if (finished) {
    return (
      <Sheet label="Morgen planen" className="mp-sheet mp-finished" onClose={onClose}>
        <Sky hello={`Alles bereit, ${name}`} title={`Dein ${day} steht`} art={wetter?.art} />
        {wetter && <Tageszeiten teile={wetter.teile} />}
        <TerminListe daten={termine} />
        {list(false)}
        <button type="button" className="mp-go" onClick={onClose}>
          Gute Nacht
        </button>
      </Sheet>
    );
  }

  const errorAt = (at: "add" | "save") =>
    error?.at === at && (
      <p className="gm-error" role="alert">
        {error.text}
      </p>
    );

  const hour = new Date().getHours();
  return (
    <Sheet label="Morgen planen" className="mp-sheet" onClose={onClose}>
      <Sky hello={`${hour >= 17 || hour < 2 ? "Guten Abend" : "Hallo"}, ${name}`} title={`So wird dein ${day}`} art={wetter?.art} />
      <form className="quick dashed mp-new" autoComplete="off" onSubmit={add}>
        <i className="bi bi-plus-lg" />
        <input type="text" aria-label="Neu für morgen" placeholder="Neu für morgen" enterKeyHint="done" value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      {errorAt("add")}
      <div className="mp-day" ref={card}>
        <div className="mp-zeit" role="status">
          <strong>
            {minutes}
            <small>min</small>
          </strong>
          <span>
            {countText(tasks.length)}
            <br />
            {platzText(minutes, plan.budget)}
          </span>
        </div>
        {list(true)}
      </div>
      {wetter && <Tageszeiten teile={wetter.teile} />}
      <TerminListe daten={termine} />
      <Group title="Von heute offen" tasks={rest.heute} onAdd={(id) => toggle(id)} />
      <Group title="Diese Woche" tasks={rest.woche} onAdd={(id) => toggle(id)} />
      {plan.evergreens.length > 0 && (
        <section>
          <Head title="Evergreens" />
          <div className="mp-chips">
            {[...plan.evergreens]
              .sort((a, b) => a.name.localeCompare(b.name, "de"))
              .map((t) => {
                const ids = evergreenIds(plan, t);
                const on = ids.some((id) => drin.includes(id));
                return (
                  <button key={t.id} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => toggle(ids[0], true, ids)}>
                    {on && <i className="bi bi-check-lg" />}
                    {t.name}
                  </button>
                );
              })}
          </div>
        </section>
      )}
      <Group title="Ohne Datum" tasks={rest.ohneDatum} onAdd={(id) => toggle(id)} />
      <Group title="Irgendwann" tasks={rest.irgendwann} onAdd={(id) => toggle(id)} />
      <Group title="Fällig, passt nicht in die Zeit" tasks={rest.serien} onAdd={(id) => toggle(id)} />
      <div className="mp-foot">
        {errorAt("save")}
        <button type="button" className="mp-go" disabled={busy} onClick={save}>
          Fertig <small>{countText(tasks.length)}</small>
        </button>
      </div>
    </Sheet>
  );
}
