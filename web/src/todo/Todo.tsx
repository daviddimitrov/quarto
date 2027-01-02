import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Sortable from "sortablejs";

import { AbendZeile } from "./AbendZeile";
import { AllView } from "./AllView";
import type { TodoApi } from "./api";
import { Aufbruch } from "./Aufbruch";
import { HeuteNoch } from "./HeuteNoch";
import { GlueckEintrag, GlueckWahl, Gluecksmomente } from "./Gluecksmomente";
import { GLUECK_TAG, glueckDone, glueckTasks } from "./gluecksmomente";
import { PlanCard, PlanSheet } from "./Morgen";
import { countText, PLAN_ID, planDay, planDone, planFor, planTasks } from "./morgen";
import { tagebuchDone, TAGEBUCH_ID, tagebuchTasks } from "./tagebuch";
import { BauchSeite, BauchSheet, WechselKarte } from "./Bauchtagebuch";
import { LohnKarte } from "./Belohnung";
import { BestellFrage } from "./Bestellungen";
import { BAUCH_ID, bauchDone, bauchTasks, bauchWechsel, phaseAm, phaseText, wechselId } from "./bauchtagebuch";
import { TagebuchSeite, TagebuchSheet } from "./Tagebuch";
import { Tickets } from "./Tickets";
import { allowedViews, todoView, viewHash, type TodoView } from "./alle";
import { formatDay, isoDate, langerTag, startOfToday } from "./dates";
import { DeadlineDialog, DeleteDialog, DetailsDialog, TaskDialog } from "./dialogs";
import { ART_ICON, auszeitText, auszeitVon } from "./auszeit";
import { altsText, aufbruchNext, evergreenChips, gehoertAufHeute, hasDue, isThisWeek, openStepsQuestion, parseQuick, waitsForEvening, sortLong, sortToday, type MenuAction } from "./logic";
import { DoneRow, RowMenu, TaskRow, type MenuState, type RowHandlers } from "./rows";
import { DateNights } from "./DateNights";
import { Retro } from "./Retro";
import { Fitness } from "./Fitness";
import { Geschenke } from "./Geschenke";
import { Kinder, KinderEinstellungen } from "./Kinder";
import { Kino } from "./Kino";
import { Konto, KontoEinfach } from "./Konto";
import { KomboBlitz, komboEinschlag } from "./Kombo";
import { komboWeiter, type Kombo } from "./kombo";
import { updateBadge } from "./push";
import type { TodoStore } from "./store";
import type { Media, Task } from "./types";
import "./todo.css";
import { EmptyState, PageHead, Skeleton } from "../ui";
import { feiern } from "../erfolg";
import { darf } from "../rechte";
import { FREIZEIT_VIEWS } from "../area";

const QUICK_INFO = (
  <>
    Mehrere To-dos mit Komma trennen.
    <br />
    Deadline mit <b>bis</b>: bis morgen, bis fr, bis 3.12., bis 3.12.2027
    <br />
    Ab zwei Tagen vorher wird sie farbig, am Tag selbst kommt sie auf Heute.
    <br />
    Mit <b>a:</b> oder <b>Arbeit:</b> vorn wird es Arbeit, etwa <b>a: Folien bis fr</b>. Arbeit ist nur Mo–Fr zu sehen.
  </>
);

type Dialog = { kind: "details" | "deadline" | "delete" | "edit"; id: string } | { kind: "new" } | null;

const ALL_VIEWS: { view: TodoView; label: string; icon: string }[] = [
  { view: "heute", label: "Heute", icon: "bi-sun" },
  { view: "alle", label: "Alle", icon: "bi-list-ul" },
  { view: "dates", label: "Date Nights", icon: "bi-hearts" },
  { view: "retro", label: "Retro Romantico", icon: "bi-chat-heart" },
  { view: "kino", label: "Kino & TV", icon: "bi-film" },
  { view: "geschenke", label: "Geschenke", icon: "bi-gift" },
  { view: "fitness", label: "Fitness", icon: "bi-activity" },
  { view: "kinder", label: "Kinder", icon: "bi-balloon-heart" },
  { view: "aufbruch", label: "Aufbruch", icon: "bi-alarm" },
  { view: "gluecksmomente", label: "Glücksmomente", icon: "bi-emoji-smile" },
  { view: "tagebuch", label: "Tagebuch", icon: "bi-journal-medical" },
  { view: "bauchtagebuch", label: "Bauchtagebuch", icon: "bi-journal-check" },
  { view: "tickets", label: "Backlog", icon: "bi-kanban" },
];
/** Einstellungen stehen am Mac unten in der Seitenleiste, im Menü gleichwertig in der Liste (wie in Finanzen). */
const SETTINGS = { view: "konto" as TodoView, label: "Einstellungen", icon: "bi-gear" };
const KINDER_SETTINGS = { ...SETTINGS, view: "einstellungen" as TodoView };

const TITLES: Record<TodoView, string> = { heute: "Heute", alle: "Alle", kino: "Kino & TV", dates: "Date Nights", retro: "Retro Romantico", fitness: "Fitness", kinder: "Kinder", geschenke: "Geschenke", aufbruch: "Aufbruch", gluecksmomente: "Glücksmomente", tagebuch: "Tagebuch", bauchtagebuch: "Bauchtagebuch", tickets: "Backlog", changelog: "Changelog", konto: "Einstellungen", einstellungen: "Einstellungen" };

/** Ansicht steht im Hash (`#/todo`, `#/todo/alle`, `#/todo/kino` …). */
function useView(): TodoView {
  const [view, setView] = useState<TodoView>(() => todoView(window.location.hash));
  useEffect(() => {
    const onHash = () => setView(todoView(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return view;
}

/** Rückgängig-Hinweis unten, mit ablaufendem Balken und Ersatz-Vorschlägen. */
function UndoToast({ store }: { store: TodoStore }) {
  const { pending, alts } = useSyncExternalStore(store.subscribe, store.getState);
  if (!pending && !alts?.locked) return null;
  const counting = alts && (alts.locked || alts.taken.length > 0);
  return (
    <div className={`toast${pending ? " run" : ""}`} key={pending?.seq ?? "alts"} role="status" style={{ ["--toast-ms" as string]: `${pending?.ms ?? 0}ms` }}>
      <span className="undo-text">{counting ? altsText(alts.taken.length, alts.minutes) : pending?.label}</span>
      <button type="button" className="undo-x" aria-label="Schließen" onClick={() => { void store.commit(); store.closeAlts(); }}>
        <i className="bi bi-x-lg" />
      </button>
      {pending && !alts?.locked ? (
        <button type="button" className="undo-btn" onClick={() => store.undo()}>
          Rückgängig <kbd className="key-hint">⌘Z</kbd>
        </button>
      ) : (
        <button type="button" className="undo-btn" onClick={() => store.closeAlts()}>
          Fertig
        </button>
      )}
      {alts && (
        <div className="undo-alts">
          <span className="alts-label">Stattdessen:</span>
          {alts.items.map((a) => {
            const taken = alts.taken.includes(String(a.id));
            return (
              <button key={a.id} type="button" className={taken ? "taken" : ""} onClick={() => store.takeAlt(String(a.id))}>
                {taken && <i className="bi bi-check2" />} {a.name}
                {!taken && a.duration ? <span className="mono">{a.duration}'</span> : null}
              </button>
            );
          })}
        </div>
      )}
      <span className="toast-bar" />
    </div>
  );
}

export function offlineText(queued: number): string {
  return `Offline. ${queued === 1 ? "1 Änderung wartet" : `${queued} Änderungen warten`}.`;
}

/** Sync wie in der bisherigen App: beim Zurückkommen, beim Fokus und alle 60 Sekunden, nie mitten in einer Eingabe. */
function useSync(store: TodoStore, busy: () => boolean) {
  useEffect(() => {
    const refresh = () => {
      if (!busy()) void store.load();
    };
    void store.load();
    const onVisible = () => {
      if (document.hidden) store.flush();
      else refresh();
    };
    const onHide = () => store.flush();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pagehide", onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pagehide", onHide);
    };
  }, [store, busy]);
}

/**
 * Ziehen innerhalb von Heute und zwischen Heute und Einmalig. Einmalig sortiert sich selbst nach Fälligkeit,
 * dort gibt es kein Umordnen per Hand. Sortable verschiebt nur zur Anzeige, die Reihenfolge kommt aus dem Store.
 */
function useSortable(store: TodoStore, todayRef: Ref, weekRef: Ref, laterRef: Ref, noDateRef: Ref, view: TodoView) {
  useEffect(() => {
    if (view !== "heute") return;
    const today = todayRef.current;
    const week = weekRef.current;
    const later = laterRef.current;
    const noDate = noDateRef.current;
    if (!today || !week || !later || !noDate) return;
    const common: Sortable.Options = {
      draggable: ".row[data-id]",
      animation: 150,
      delay: 220,
      delayOnTouchOnly: true,
      filter: ".check, .more, .subtask, a",
      preventOnFilter: false,
      ghostClass: "ghost",
      // Beim Ziehen klappt die Erledigt-Liste weg, damit Einmalig direkt unter Heute liegt
      onStart: () => document.body.classList.add("dragging"),
      onEnd: (evt) => {
        document.body.classList.remove("dragging");
        const { item, from, to, oldIndex, newIndex } = evt;
        if (from === to && oldIndex === newIndex) return;
        // DOM zurücksetzen, React zeichnet die neue Reihenfolge selbst
        item.remove();
        from.insertBefore(item, from.children[oldIndex ?? 0] ?? null);
        // Einmalig hat drei Listen: „Diese Woche“ merkt sich das Ziehen (woche), „Irgendwann“ und „Ohne Datum“ nehmen es zurück
        store.move(item.dataset.id ?? "", to === today ? "today" : "long", evt.newDraggableIndex ?? 0, to === today ? undefined : to === week);
      },
    };
    const sortables = [
      Sortable.create(today, { ...common, group: { name: "tasks", pull: true, put: true } }),
      // In Einmalig dürfen nur einmalige Aufgaben zurück, umsortieren per Hand geht dort nicht
      ...[week, later, noDate].map((list) => Sortable.create(list, { ...common, sort: false, group: { name: "tasks", pull: true, put: (_to, _from, el) => el.dataset.long === "true" } })),
    ];
    return () => sortables.forEach((s) => s.destroy());
  }, [store, todayRef, weekRef, laterRef, noDateRef, view]);
}

type Ref = React.RefObject<HTMLDivElement | null>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const KOMBO_KEY = "quarto.kombo";

const CONFETTI_COLORS = ["#7B6CF6", "#EC4FA8", "#FFA84D"];

/** Kurzer Konfetti-Regen in den Logo-Farben, wenn die Glücksmomente gewählt sind. */
function Confetti({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 2800);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: 90 }, (_, i) => (
        <span
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            top: `${-10 - ((i * 17) % 30)}%`,
            background: CONFETTI_COLORS[i % 3],
            animationDelay: `${(i % 15) * 30}ms`,
            ["--drift" as string]: `${((i * 53) % 120) - 60}px`,
            ["--spin" as string]: `${(i % 2 ? 1 : -1) * (360 + ((i * 29) % 360))}deg`,
          }}
        />
      ))}
    </div>
  );
}

function AufbruchStrip({ store }: { store: TodoStore }) {
  const { aufbruch } = useSyncExternalStore(store.subscribe, store.getState);
  const now = new Date();
  const next = aufbruchNext(aufbruch, isoDate(startOfToday()), now.getHours() * 60 + now.getMinutes());
  if (!next) return null;
  return (
    <a className="ab-strip" href={viewHash("aufbruch")}>
      <i className="bi bi-alarm" />
      <span>
        <span className="mono">{next.next.start}</span> {next.next.name}
      </span>
      {next.after && (
        <span className="muted">
          danach {next.after.name} {next.after.start}
        </span>
      )}
    </a>
  );
}

export function Todo({ store, api, nav, brand, area = "todo" }: { store: TodoStore; api: TodoApi; nav?: ReactNode; brand?: ReactNode; area?: "todo" | "freizeit" | "kinder" }) {
  const view = useView();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => store.setView(view), [store, view]);
  // In den Einstellungen abgeschaltete Tagebücher: kein Menüpunkt, ein alter Link führt zu Heute
  const ausgeschaltet = (v: TodoView) => (v === "tagebuch" && !!state.tagebuch?.aus) || (v === "bauchtagebuch" && !!state.bauch?.aus);
  const versteckt = ausgeschaltet(view);
  useEffect(() => {
    if (versteckt) window.location.hash = viewHash("heute");
  }, [versteckt]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Eben Abgehaktes leuchtet noch kurz an seinem Platz
  const [lohn, setLohn] = useState<Task[]>([]);
  useEffect(() => setLohn([]), [view]);
  // Rückgängig gemacht: steht wieder normal in der Liste. Nur Heute zählt, in Alle steht Abgehaktes bis zum nächsten Laden weiter mit today = 1
  useEffect(() => {
    const zurueck = (t: Task) => !!state.today?.some((o) => o.id === t.id);
    setLohn((l) => (l.some(zurueck) ? l.filter((t) => !zurueck(t)) : l));
  }, [state.today]);
  // Kombo gilt je Gerät und läuft weiter, wenn die App zu ist
  const [kombo, setKombo] = useState<Kombo | null>(() => JSON.parse(localStorage.getItem(KOMBO_KEY) ?? "null"));
  useEffect(() => localStorage.setItem(KOMBO_KEY, JSON.stringify(kombo)), [kombo]);
  // Rückgängig nimmt auch die Kombo-Stufe zurück
  const vorKombo = useRef<{ id: string; kombo: Kombo | null } | null>(null);
  useEffect(() => {
    const vor = vorKombo.current;
    if (!vor || !state.today?.some((t) => String(t.id) === vor.id)) return;
    vorKombo.current = null;
    setKombo(vor.kombo);
  }, [state.today]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [weekOpen, setWeekOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const [noDateOpen, setNoDateOpen] = useState(true);
  // Handy: Heute und Planen als Reiter, Evergreens unten in Planen. Am Mac stehen beide Spalten nebeneinander.
  const [tab, setTab] = useState<"heute" | "planen">("heute");
  const [confetti, setConfetti] = useState(false);
  const endConfetti = useCallback(() => setConfetti(false), []);
  const [quick, setQuick] = useState("");
  // Eben Angelegtes steht kurz mit Name und Datum im Feld, bis man weitertippt
  const [angelegt, setAngelegt] = useState<ReturnType<typeof parseQuick>>([]);
  useEffect(() => {
    if (!angelegt.length) return;
    const timer = setTimeout(() => setAngelegt([]), 4000);
    return () => clearTimeout(timer);
  }, [angelegt]);
  const [info, setInfo] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  // Menü zu, sobald eine Ansicht gewählt ist
  useEffect(() => setNavOpen(false), [view]);
  const todayRef = useRef<HTMLDivElement>(null);
  const weekRef = useRef<HTMLDivElement>(null);
  const laterRef = useRef<HTMLDivElement>(null);
  const noDateRef = useRef<HTMLDivElement>(null);
  const quickRef = useRef<HTMLInputElement>(null);

  // Für den Sync: nicht neu laden, solange Menü oder Dialog offen sind, gezogen oder getippt wird
  const busyRef = useRef(false);
  busyRef.current = !!menu || !!dialog || !!quick;
  const busy = useCallback(() => busyRef.current || document.body.classList.contains("dragging"), []);
  useSync(store, busy);
  useSortable(store, todayRef, weekRef, laterRef, noDateRef, view);

  const plan = planFor(state.plan);
  const [planOpen, setPlanOpen] = useState(false);
  const [tagebuchOpen, setTagebuchOpen] = useState(false);
  const [bauchOpen, setBauchOpen] = useState(false);
  // Fest ganz unten: Phasenwechsel, beide Tagebücher, Wahl, Glücksmoment, dann „Morgen planen“. Alles keine gespeicherten Aufgaben
  const openToday = () => [...store.openToday(), ...bauchWechsel(store.getState().bauch), ...tagebuchTasks(store.getState().tagebuch), ...bauchTasks(store.getState().bauch), ...glueckTasks(store.getState().glueck), ...planTasks(planFor(store.getState().plan))];
  const fixed = (t: Task) => t.id === PLAN_ID || t.id === TAGEBUCH_ID || t.id === BAUCH_ID || /^(glueck-|bauch-ab-)/.test(String(t.id));
  const allToday = openToday();
  const done = [...state.done, ...tagebuchDone(state.tagebuch), ...bauchDone(state.bauch), ...glueckDone(state.glueck), ...planDone(plan)];
  const abendAb = state.profile?.abendAb ?? "18:00";
  const evening = allToday.filter((t) => waitsForEvening(t, new Date(), abendAb));
  const tasks = allToday.filter((t) => !waitsForEvening(t, new Date(), abendAb));
  // Zum Anzeigen mit den noch leuchtenden, gezählt werden nur offene
  const leuchtet = lohn.filter((t) => !allToday.some((o) => o.id === t.id));
  const gezeigt = leuchtet.length ? [...sortToday([...(state.today ?? []), ...leuchtet]), ...allToday.filter(fixed)] : allToday;
  const abends = gezeigt.filter((t) => waitsForEvening(t, new Date(), abendAb));
  const jetzt = gezeigt.filter((t) => !waitsForEvening(t, new Date(), abendAb));
  const [eveningOpen, setEveningOpen] = useState(false);
  // Zahl am App-Icon: offene Aufgaben von heute ohne wartende Abend-To-dos, erst wenn Heute geladen ist
  const badge = state.today === null ? null : tasks.length;
  useEffect(() => updateBadge(badge), [badge]);
  const long = sortLong(state.long ?? []);
  const week = long.filter((t) => isThisWeek(t));
  const later = long.filter((t) => !isThisWeek(t) && hasDue(t));
  const noDate = long.filter((t) => !isThisWeek(t) && !hasDue(t));

  // Tastenkürzel am Mac: N oder L ins Einmalig-Feld (in Alle: N neue Aufgabe), ⌘Z rückgängig, Esc raus
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (e.key === "Escape") {
        setInfo(false);
        setNavOpen(false);
        if (typing) target.blur();
        return;
      }
      if (!typing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && store.getState().pending) {
        e.preventDefault();
        store.undo();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open], .dialog-seite")) return;
      const current = store.getState().view;
      if (current === "alle" && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setDialog({ kind: "new" });
      }
      if (current !== "heute") return;
      if (e.key.toLowerCase() === "n" || e.key.toLowerCase() === "l") {
        e.preventDefault();
        setTimeout(() => quickRef.current?.focus(), 0);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [store]);

  const h: RowHandlers = {
    onToggle: (id) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    onCheck: (task) => {
      const question = openStepsQuestion(task);
      // Offene Unteraufgaben gingen beim Abhaken verloren, darum vorher nachfragen
      if (question && !window.confirm(question)) return;
      const offen = () => openToday().filter((t) => !waitsForEvening(t, new Date(), abendAb));
      const rest = offen();
      // Letzte offene Aufgabe von Heute: erst leuchtet die Karte, dann geht es durch die Sterne, außer sie wurde zurückgeholt
      if (view === "heute" && rest.length === 1 && String(rest[0].id) === String(task.id))
        setTimeout(() => {
          if (offen().length === 0) feiern("sternenflug", "Alles erledigt", evening.length ? `Abends noch ${evening.length}` : countText(done.length + 1));
        }, 900);
      store.run("done", [String(task.id)]);
      setLohn((l) => [...l.filter((t) => t.id !== task.id), task]);
      if (view !== "heute") return;
      const next = komboWeiter(kombo, rest.filter((t) => !fixed(t) && String(t.id) !== String(task.id)), Date.now());
      vorKombo.current = { id: String(task.id), kombo };
      setKombo(next);
      if (next.stufe > 1) komboEinschlag(next.stufe);
    },
    onSubtask: (id, sub) => store.toggleSubtask(id, sub),
    onOpen: (id) => {
      // Das Wochen-To-do führt gleich zum Training (fitness.py legt es an)
      if (view === "heute" && id === "fitness" && allowedViews().includes("fitness")) window.location.hash = viewHash("fitness");
      else setDialog({ kind: view === "alle" ? "edit" : "details", id });
    },
    onMenu: (next) => setMenu((m) => (m?.id === next.id ? null : next)),
    // In Alle schaltet der Kreis um, in Planen holt er auf Heute
    onSwipeToday: (id) => store.run(view === "alle" && store.find(id)?.today === 1 ? "not-today" : "to-today", [id]),
    onAktiv: (id) => store.setInaktiv(id, false),
  };

  const pick = (action: MenuAction, id: string) => {
    setMenu(null);
    if (action === "details" || action === "deadline" || action === "delete" || action === "edit") setDialog({ kind: action, id });
    else if (action === "ev-today") store.evergreenToToday(id);
    else if (action === "inaktiv" || action === "aktiv") store.setInaktiv(id, action === "inaktiv");
    else store.run(action, [id]);
  };
  const closeMenu = useCallback(() => setMenu(null), []);

  const dialogTask = dialog && dialog.kind !== "new" ? store.find(dialog.id) : undefined;
  // Konten mit Rolle sehen nur ihre Ansichten (rollen.json), Einstellungen immer
  const freizeit = area === "freizeit";
  const bereich = (v: TodoView) => (v === "kinder" ? "kinder" : FREIZEIT_VIEWS.includes(v) ? "freizeit" : "todo");
  const VIEWS = ALL_VIEWS.filter((v) => allowedViews().includes(v.view) && bereich(v.view) === area && !ausgeschaltet(v.view));
  // Jeder Bereich hat eigene Einstellungen
  const settings = area === "kinder" ? KINDER_SETTINGS : SETTINGS;
  const settingsHash = `#/${area}/${settings.view}`;
  const MENU = [...VIEWS, settings];
  const alle = view === "alle";
  const heute = view === "heute";
  // Wie bisher: Zahl der verfügbaren Filme und Serien neben Kino & TV
  const mediaCount = (store.cached<Media[]>("media") ?? []).filter((m) => m.available).length;
  const counts: Partial<Record<TodoView, number>> = { heute: tasks.length, kino: mediaCount };
  const chips = evergreenChips(state.evergreens, state.today ?? []);
  const todayRow = (t: Task) => {
    if (leuchtet.includes(t)) return <LohnKarte key={`lohn-${t.id}`} task={t} state={state} stufe={kombo?.stufe ?? 1} onUndo={() => store.undo()} onEnde={() => setLohn((l) => l.filter((o) => o !== t))} />;
    if (plan && t.id === PLAN_ID) return <PlanCard key={t.id} plan={plan} onOpen={() => setPlanOpen(true)} />;
    if (t.id === TAGEBUCH_ID) return <AbendZeile key={t.id} art="tag" name="Tagebuch" text="Wie war dein Tag?" onOpen={() => setTagebuchOpen(true)} />;
    if (state.bauch && t.id === BAUCH_ID) return <AbendZeile key={t.id} art="bauch" name="Bauchtagebuch" text={phaseText(phaseAm(state.bauch.phasen, state.bauch.heute), state.bauch.heute) ?? "Wie geht es deinem Bauch?"} onOpen={() => setBauchOpen(true)} />;
    const wechsel = state.bauch?.wechsel.find((w) => wechselId(w) === t.id);
    if (wechsel) return <WechselKarte key={t.id} wechsel={wechsel} api={api} store={store} />;
    if (state.glueck && t.id === GLUECK_TAG) return <GlueckEintrag key={t.id} glueck={state.glueck} api={api} store={store} />;
    if (state.glueck?.wahl && String(t.id).startsWith("glueck-")) return <GlueckWahl key={t.id} glueck={state.glueck} wahl={state.glueck.wahl} api={api} store={store} onDone={() => setConfetti(true)} />;
    return <TaskRow key={t.id} task={t} kind="today" open={open.has(String(t.id))} h={h} />;
  };
  // Hilfe steht direkt unter dem Feld
  const quickForm = (ref?: React.RefObject<HTMLInputElement>) => (
    <>
    <form
      className={`quick dashed${angelegt.length ? " angelegt" : ""}`}
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        store.quickAdd(quick);
        setAngelegt(parseQuick(quick));
        setQuick("");
        // Ohne Termin landet es in Ohne Datum, also aufklappen, damit man es sieht
        setNoDateOpen(true);
      }}
    >
      <i className={`bi ${angelegt.length ? "bi-check" : "bi-plus-lg"}`} />
      <span className="quick-neu" role="status">
        {angelegt.map((t, i) => (
          <span key={i}>
            <b>{t.name}</b>
            <small>{gehoertAufHeute(t) ? "Steht auf Heute" : t.deadline ? langerTag(t.deadline) : "Ohne Datum"}</small>
          </span>
        ))}
      </span>
      <input
        ref={ref}
        type="text"
        aria-label="Neue einmalige Aufgabe"
        placeholder="Einmalig: Steuer bis 31.7."
        enterKeyHint="done"
        value={quick}
        onClick={() => setAngelegt([])}
        onChange={(e) => {
          setAngelegt([]);
          setQuick(e.target.value);
        }}
      />
      <kbd className="key-hint">N</kbd>
      <button type="button" className="info-btn" aria-label="Hilfe" onClick={() => setInfo(!info)}>
        <i className="bi bi-info-circle" />
      </button>
    </form>
    {info && (
      <button type="button" className="pop-inline" onClick={() => setInfo(false)}>
        {QUICK_INFO}
      </button>
    )}
    </>
  );

  return (
    <div className="app todo">
      <aside className="sidebar">
        {nav}
        <div className="side-section">{freizeit ? "Freizeit" : area === "kinder" ? "Kinder" : "To-Do"}</div>
        <nav className="side-nav">
          {VIEWS.map((v) => (
            <a key={v.view} className={`side-link${view === v.view ? " active" : ""}`} href={viewHash(v.view)}>
              <i className={`bi ${v.icon}`} />
              <span>{v.label}</span>
              <span className="count mono">{counts[v.view] || ""}</span>
            </a>
          ))}
        </nav>
        <a className={`side-link side-account${view === settings.view ? " active" : ""}`} href={settingsHash}>
          <i className={`bi ${settings.icon}`} />
          <span>{settings.label}</span>
        </a>
      </aside>

      <main className="main">
        <div className="content todo-content">
          <header className="topbar">
            <button type="button" className={`icon-btn${navOpen ? " active" : ""}`} onClick={() => setNavOpen(!navOpen)} aria-label="Menü" aria-expanded={navOpen}>
              <i className={`bi ${navOpen ? "bi-x-lg" : "bi-list"}`} />
            </button>
            {brand}
          </header>
          {navOpen && (
            <>
              <button type="button" className="menu-backdrop" aria-label="Menü schließen" onClick={() => setNavOpen(false)} />
              <nav className="menu">
                {MENU.map((v) => (
                  <a key={v.view} className={`side-link${view === v.view ? " active" : ""}`} href={v === settings ? settingsHash : viewHash(v.view)} onClick={() => setNavOpen(false)}>
                    <i className={`bi ${v.icon}`} />
                    <span>{v.label}</span>
                    <span className="count mono">{counts[v.view] || ""}</span>
                  </a>
                ))}
              </nav>
            </>
          )}

          {/* Einstellungen und Fitness setzen ihren Titel selbst */}
          {view !== "fitness" && view !== "konto" && view !== "einstellungen" && (
            <PageHead title={TITLES[view]} meta={heute && <>{kombo && <KomboBlitz kombo={kombo} />}{formatDay(startOfToday())}</>} />
          )}

          {heute &&
            (["vacation", "travel"] as const).map((art) => {
              const zeit = auszeitVon(state.profile, art);
              return (
                zeit && (
                  <div key={art} className="banner">
                    <i className={`bi ${ART_ICON[art]}`} />
                    <span>{auszeitText(art, zeit)}</span>
                  </div>
                )
              );
            })}
          {state.offline && state.queued > 0 && (
            <div className="banner offline">
              <i className="bi bi-wifi-off" />
              <span>{offlineText(state.queued)}</span>
            </div>
          )}
          {state.error && (
            <button type="button" className="banner warn" onClick={() => store.dismissError()}>
              <i className="bi bi-exclamation-triangle" />
              <span>{state.error}</span>
            </button>
          )}
          {view === "kino" && <Kino api={api} store={store} />}
          {view === "dates" && <DateNights api={api} store={store} />}
          {view === "retro" && <Retro api={api} store={store} />}
          {view === "fitness" && <Fitness api={api} store={store} />}
          {view === "kinder" && <Kinder api={api} store={store} />}
          {view === "einstellungen" && <KinderEinstellungen api={api} store={store} />}
          {view === "geschenke" && <Geschenke api={api} store={store} />}
          {view === "aufbruch" && <Aufbruch api={api} store={store} />}
          {view === "gluecksmomente" && <Gluecksmomente api={api} store={store} onWahl={() => setConfetti(true)} />}
          {view === "tagebuch" && state.tagebuch && <TagebuchSeite tagebuch={state.tagebuch} api={api} store={store} />}
          {view === "bauchtagebuch" && state.bauch && <BauchSeite bauch={state.bauch} api={api} store={store} />}
          {(view === "tickets" || view === "changelog") && <Tickets api={api} store={store} log={view === "changelog"} />}
          {view === "konto" && (area === "todo" && darf("todo") ? <Konto api={api} store={store} /> : <KontoEinfach api={api} basis={settingsHash} bereich="freizeit" />)}
          {alle && (
            <AllView store={store} open={open} h={h} onNew={() => setDialog({ kind: "new" })} onEdit={(id) => setDialog({ kind: "edit", id })} onMenu={h.onMenu} />
          )}
          {heute && (
            <>
          <AufbruchStrip store={store} />

          <div className="seg seg-small heute-tabs" role="tablist" aria-label="Heute oder Planen">
            <button type="button" role="tab" aria-selected={tab === "heute"} className={tab === "heute" ? "active" : ""} onClick={() => setTab("heute")}>
              Heute
            </button>
            <button type="button" role="tab" aria-selected={tab === "planen"} className={tab === "planen" ? "active" : ""} onClick={() => setTab("planen")}>
              Planen
            </button>
          </div>

          <div className={`columns tab-${tab}`}>
            <section className="col-today">
              {state.bestellungen?.map((b) => <BestellFrage key={b.id} bestellung={b} api={api} store={store} />)}
              <div className="list" ref={todayRef}>
                {state.today === null && <Skeleton rows={6} />}
                {state.today !== null && jetzt.length === 0 &&
                  (evening.length > 0 ? (
                    <EmptyState icon="bi-check2-circle" tone="celebrate" title={`Abends noch ${evening.length}`} />
                  ) : done.length > 0 ? (
                    <EmptyState icon="bi-check2-circle" tone="celebrate" title="Alles erledigt" />
                  ) : (
                    <EmptyState icon="bi-sun" title="Heute frei" />
                  ))}
                {jetzt.filter((t) => !fixed(t)).map(todayRow)}
              </div>
              {/* Außerhalb der Liste, damit beim Ziehen nichts darunter landet */}
              {tasks.filter(fixed).map(todayRow)}
              {/* Abend-To-dos warten eingeklappt bis zur eingestellten Uhrzeit */}
              {abends.length > 0 && (
                <div className="done-section">
                  <AbendZeile art="abend" name="Abends" offen={eveningOpen} onOpen={() => setEveningOpen(!eveningOpen)} />
                  {eveningOpen && (
                    <div className="list">
                      {abends.map(todayRow)}
                    </div>
                  )}
                </div>
              )}
              {/* Erledigtes ist eingeklappt, bis man es aufklappt */}
              {done.length > 0 && (
                <div className={`done-section${doneOpen ? "" : " collapsed"}`}>
                  <button type="button" className="section-head" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
                    <span>Erledigt</span>
                    <span className="mono muted">{done.length}</span>
                    <span className="rule" />
                    <i className="bi bi-chevron-down chevron" />
                  </button>
                  {doneOpen && (
                    <div className="list done-list">
                      {done.map((d) => (
                        <DoneRow key={d.id} item={d} onReopen={(id) => store.reopen(id)} />
                      ))}
                    </div>
                  )}
                </div>
              )}
              {plan?.geplant && (
                <button type="button" className="mp-steht" onClick={() => setPlanOpen(true)}>
                  <i className="bi bi-moon-stars" />
                  <span>
                    {planDay(plan)} steht
                  </span>
                  <u>Ändern</u>
                </button>
              )}
            </section>

            <section className="col-long">
              <HeuteNoch api={api} ort={state.profile?.ort} />
              {quickForm(quickRef)}
              <button type="button" className={`section-head${weekOpen ? "" : " folded"}`} aria-expanded={weekOpen} onClick={() => setWeekOpen(!weekOpen)}>
                <span>Diese Woche</span>
                <span className="mono muted">{week.length || ""}</span>
                <span className="rule" />
                <i className="bi bi-chevron-down chevron" />
              </button>
              <div className={`list long${weekOpen ? "" : " folded"}`} ref={weekRef}>
                {weekOpen && state.long !== null && week.length === 0 && <div className="empty">Nichts diese Woche</div>}
                {week.map((t) => (
                  <TaskRow key={t.id} task={t} kind="long" open={open.has(String(t.id))} h={h} />
                ))}
              </div>
              <button type="button" className={`section-head later-head${laterOpen ? "" : " folded"}`} aria-expanded={laterOpen} onClick={() => setLaterOpen(!laterOpen)}>
                <span>Irgendwann</span>
                <span className="mono muted">{later.length || ""}</span>
                <span className="rule" />
                <i className="bi bi-chevron-down chevron" />
              </button>
              {/* Eingeklappt bleibt die Liste im DOM, damit man beim Ziehen hineinlegen kann */}
              <div className={`list long later${laterOpen ? "" : " folded"}`} ref={laterRef}>
                {laterOpen && state.long !== null && later.length === 0 && <div className="empty">Nichts</div>}
                {later.map((t) => (
                  <TaskRow key={t.id} task={t} kind="long" open={open.has(String(t.id))} h={h} />
                ))}
              </div>
              <button type="button" className={`section-head later-head${noDateOpen ? "" : " folded"}`} aria-expanded={noDateOpen} onClick={() => setNoDateOpen(!noDateOpen)}>
                <span>Ohne Datum</span>
                <span className="mono muted">{noDate.length || ""}</span>
                <span className="rule" />
                <i className="bi bi-chevron-down chevron" />
              </button>
              <div className={`list long later${noDateOpen ? "" : " folded"}`} ref={noDateRef}>
                {noDateOpen && state.long !== null && noDate.length === 0 && <div className="empty">Nichts</div>}
                {noDate.map((t) => (
                  <TaskRow key={t.id} task={t} kind="long" open={open.has(String(t.id))} h={h} />
                ))}
              </div>
              <div className="drag-hint">← heute</div>
            </section>
          </div>

          {/* Handy: Evergreens nur im Reiter Planen, am Mac wie bisher unten */}
          {chips.length > 0 && (
            <section className="evergreen-bar">
              <div className="section-head static">
                <span>Evergreens</span>
                <span className="rule" />
              </div>
              <div className="chips">
                {chips.map(({ task, used }) => (
                  <button
                    key={task.id}
                    type="button"
                    className={`chip-btn${used ? " used" : ""}`}
                    disabled={used}
                    onClick={() => store.evergreenToToday(String(task.id))}
                  >
                    <i className={`bi ${used ? "bi-check" : "bi-plus"}`} />
                    {task.name}
                  </button>
                ))}
              </div>
            </section>
          )}
            </>
          )}
        </div>
      </main>

      {tagebuchOpen && state.tagebuch && <TagebuchSheet tagebuch={state.tagebuch} datum={state.tagebuch.heute} api={api} store={store} onClose={() => setTagebuchOpen(false)} />}
      {bauchOpen && state.bauch && <BauchSheet bauch={state.bauch} datum={state.bauch.heute} api={api} store={store} onClose={() => setBauchOpen(false)} />}
      {planOpen && plan && <PlanSheet plan={plan} api={api} store={store} name={cap(String(state.profile?.name ?? ""))} ort={state.profile?.ort} onClose={() => setPlanOpen(false)} />}
      {menu && <RowMenu menu={menu} onPick={pick} onClose={closeMenu} />}
      {dialog?.kind === "details" && dialogTask && (
        <DetailsDialog
          task={dialogTask}
          onClose={() => setDialog(null)}
          onSave={(subs, notiz, tageszeit, zuhause) => {
            store.saveDetails(dialog.id, subs, notiz, tageszeit, zuhause);
            if (subs.trim() || notiz.trim()) setOpen((prev) => new Set(prev).add(dialog.id));
            setDialog(null);
          }}
        />
      )}
      {(dialog?.kind === "new" || (dialog?.kind === "edit" && dialogTask)) && (
        <TaskDialog
          task={dialogTask ?? null}
          kontext={state.allKontext}
          error={state.error}
          onClose={() => setDialog(null)}
          onSave={async (form) => {
            const ok = await store.saveTask(dialog.kind === "edit" ? dialog.id : null, form);
            if (ok) setDialog(null);
            return ok;
          }}
        />
      )}
      {dialog?.kind === "deadline" && dialogTask && (
        <DeadlineDialog
          task={dialogTask}
          onClose={() => setDialog(null)}
          onSave={(value) => {
            store.setDeadline(dialog.id, value);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "delete" && dialogTask && (
        <DeleteDialog
          task={dialogTask}
          onClose={() => setDialog(null)}
          onDelete={() => {
            store.remove(dialog.id);
            setDialog(null);
          }}
        />
      )}
      {/* Beim Abhaken in Heute steckt Rückgängig in der leuchtenden Karte */}
      {!(heute && state.pending?.action === "done") && <UndoToast store={store} />}
      {confetti && <Confetti onDone={endConfetti} />}
    </div>
  );
}

