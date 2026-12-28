import { useEffect, useRef, useState } from "react";
import Sortable from "sortablejs";

import { accountLabel, type Api, type IncomeLine, type PinStatus, type Settings } from "../api";
import { eur, monthLabel, monthToClose, shiftMonth } from "../format";
import { AmountInput, useAsync } from "../ui";
import { EnterPin, NewPin, SignInAgain } from "../Pin";
import { Gruppe, Neu, Schalter, Schritte, Seite, useSofort, useUnterseite, Zeile } from "../../Einstellungsliste";
import { Anmeldung, AnmeldungGruppe } from "../../Sicherheit";
import { Formular } from "../../todo/dialogs";

const SPLIT_ACCOUNTS = ["hohe_kante", "urlaub", "quatschgeld", "etf"];
const BASIS = "#/finanzen/einstellungen";
const PIN_TEXT: Record<PinStatus, string> = { an: "An, auf allen Geräten", aus: "Aus", neu: "Noch keine festgelegt", anmelden: "Neu anmelden nötig" };

const splitText = (shares: Record<string, number>) =>
  SPLIT_ACCOUNTS.filter((a) => shares[a])
    .map((a) => `${accountLabel(a)} ${Math.round(shares[a] * 100)} %`)
    .join(", ");

type Aendern = (patch: Partial<Settings>) => Promise<void>;

/** Einstellungen von Finanzen: Liste mit Einkünften, Hoher Kante, Sparzielen, Aufteilung, PIN und Anmeldung. */
export function SettingsTab({ api }: { api: Api }) {
  const seite = useUnterseite();
  const [pin, setPin] = useState<PinStatus | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const { wert: settings, ladefehler, aendern } = useSofort<Settings>(
    async () => (await api.state()).settings,
    (s) => api.saveSettings(s),
  );
  useEffect(() => {
    api.pin().then(
      (r) => setPin(r.status),
      () => undefined,
    );
  }, [api]);
  const speichern: Aendern = (patch) => {
    setFehler(null);
    return aendern(patch);
  };
  /** Für Änderungen ohne Dialog, der den Fehler zeigen könnte */
  const direkt = (patch: Partial<Settings>) => void speichern(patch).catch(() => setFehler("Nicht gespeichert, bitte noch einmal versuchen."));

  if (seite === "anmeldung") return <Anmeldung config={api.config} zurueck={BASIS} />;
  if (seite === "pin")
    return (
      <Seite titel="PIN" zurueck={BASIS}>
        <LockSetting api={api} status={pin} setStatus={setPin} />
      </Seite>
    );
  if (!settings)
    return (
      <Seite fehler={ladefehler ? "Die Einstellungen konnten nicht geladen werden." : null}>
        {!ladefehler && <p className="loading">Lade …</p>}
        <AnmeldungGruppe basis={BASIS} />
      </Seite>
    );

  const thisMonth = shiftMonth(monthToClose(new Date()), 1);
  const incomeNow = settings.income
    .filter((l) => (!l.valid_from || l.valid_from <= thisMonth) && (!l.valid_to || thisMonth <= l.valid_to))
    .reduce((sum, l) => sum + l.amount, 0);
  const rules = [...settings.split_rules].sort((a, b) => a.valid_from.localeCompare(b.valid_from));

  if (seite === "einkuenfte")
    return (
      <Seite titel="Einkünfte" zurueck={BASIS} fehler={fehler}>
        <IncomeEditor lines={settings.income} now={incomeNow} onChange={(income) => speichern({ income })} />
      </Seite>
    );
  if (seite === "hohe-kante")
    return (
      <Seite titel="Hohe Kante" zurueck={BASIS} fehler={fehler}>
        <Gruppe titel="Notgroschen">
          <Schritte titel="Monatslöhne" text="immer auf der Hohen Kante" wert={settings.hohe_kante_months} min={0} max={24} weite={1} onChange={(hohe_kante_months) => direkt({ hohe_kante_months })} />
        </Gruppe>
        <SonderpostenEditor items={settings.sonderposten} onChange={(sonderposten) => speichern({ sonderposten })} />
      </Seite>
    );
  if (seite === "sparziele")
    return (
      <Seite titel="Sparziele" zurueck={BASIS} fehler={fehler}>
        <GoalsEditor items={settings.goals} onChange={(goals) => speichern({ goals })} onMove={(goals) => direkt({ goals })} />
      </Seite>
    );
  if (seite === "aufteilung")
    return (
      <Seite titel="Aufteilung" zurueck={BASIS} fehler={fehler}>
        {/* Eine neue Regel gilt ab dem nächsten Abschluss */}
        <SplitEditor rules={rules} from={thisMonth} onChange={(split_rules) => speichern({ split_rules })} />
      </Seite>
    );

  const names = (items: { name: string }[]) => items.map((i) => i.name).join(", ");
  return (
    <Seite>
      <Gruppe titel="Geld">
        <Zeile icon="bi-wallet2" titel="Einkünfte" text="im Monat" rechts={eur(incomeNow, true)} href={`${BASIS}/einkuenfte`} />
        <Zeile icon="bi-safe" titel="Hohe Kante" text={[`${settings.hohe_kante_months} ${settings.hohe_kante_months === 1 ? "Monatslohn" : "Monatslöhne"}`, names(settings.sonderposten)].filter(Boolean).join(" + ")} href={`${BASIS}/hohe-kante`} />
        <Zeile icon="bi-bullseye" titel="Sparziele" text={names(settings.goals) || "Noch keins"} href={`${BASIS}/sparziele`} />
        <Zeile icon="bi-pie-chart" titel="Aufteilung" text={splitText(rules.at(-1)?.shares ?? {}) || "Noch keine"} href={`${BASIS}/aufteilung`} />
      </Gruppe>
      <Gruppe titel="Schutz">
        <Zeile icon="bi-lock" titel="PIN" text={pin ? PIN_TEXT[pin] : undefined} href={`${BASIS}/pin`} />
      </Gruppe>
      <AnmeldungGruppe basis={BASIS} />
    </Seite>
  );
}

/** Aufteilung der Überschüsse: bisherige Regeln, neueste zuerst, und eine neue ab dem nächsten Abschluss. */
function SplitEditor({ rules, from, onChange }: { rules: Settings["split_rules"]; from: string; onChange: (rules: Settings["split_rules"]) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="es-gruppe">
      {rules.length > 0 && (
        <div className="es-karte">
          {[...rules].reverse().map((r) => (
            <div key={r.valid_from} className="es-inhalt">
              <div className="es-kopf">ab {monthLabel(r.valid_from)}</div>
              <div className="es-balken" aria-hidden="true">
                {SPLIT_ACCOUNTS.filter((a) => r.shares[a]).map((a) => (
                  <i key={a} style={{ flex: r.shares[a] }} />
                ))}
              </div>
              <p>{splitText(r.shares)}</p>
            </div>
          ))}
        </div>
      )}
      <Neu text={`Neue Aufteilung ab ${monthLabel(from)}`} onClick={() => setOpen(true)} />
      <p className="es-hinweis">So verteilt der Abschluss, was am Monatsende übrig ist.</p>
      {open && (
        <SplitDialog
          base={rules.at(-1)?.shares ?? {}}
          from={from}
          onClose={() => setOpen(false)}
          onSave={(shares) => onChange([...rules.filter((r) => r.valid_from !== from), { valid_from: from, shares }]).then(() => setOpen(false))}
        />
      )}
    </div>
  );
}

function SplitDialog({ base, from, onSave, onClose }: { base: Record<string, number>; from: string; onSave: (shares: Record<string, number>) => Promise<void>; onClose: () => void }) {
  const [shares, setShares] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(SPLIT_ACCOUNTS.map((a) => [a, Math.round((base[a] ?? 0) * 100)])),
  );
  const sum = Object.values(shares).reduce<number>((s, v) => s + (v ?? 0), 0);
  return (
    <Formular
      title={`Aufteilung ab ${monthLabel(from)}`}
      gesperrt={sum !== 100}
      onClose={onClose}
      onSave={() => onSave(Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, (v ?? 0) / 100])))}
    >
      {SPLIT_ACCOUNTS.map((a) => (
        <AmountInput key={a} label={`${accountLabel(a)} in Prozent`} value={shares[a]} onChange={(v) => setShares({ ...shares, [a]: v })} />
      ))}
      <p className="small" role="status">
        {sum === 100 ? "Zusammen 100 %" : `Zusammen ${sum} %, es müssen 100 % sein.`}
      </p>
    </Formular>
  );
}

const KINDS: [string, string][] = [
  ["lohn", "Lohn"],
  ["kindergeld", "Kindergeld"],
  ["elterngeld", "Elterngeld"],
  ["sonstiges", "Sonstiges"],
];

const zeitraum = (l: IncomeLine) =>
  [l.valid_from && `ab ${monthLabel(l.valid_from)}`, l.valid_to && `bis ${monthLabel(l.valid_to)}`].filter(Boolean).join(" ") || "unbefristet";

/** Was der Dialog bearbeitet: ein Eintrag der Liste oder ein neuer am Ende. */
function useEintrag<T>(items: T[], leer: T, onChange: (items: T[]) => Promise<void>) {
  const [offen, setOffen] = useState<number | null>(null);
  const neu = offen === items.length;
  const zu = () => setOffen(null);
  return {
    oeffnen: setOffen,
    neu: () => setOffen(items.length),
    dialog: offen !== null && {
      start: items[offen] ?? leer,
      onClose: zu,
      onSave: (item: T) => onChange(neu ? [...items, item] : items.map((x, i) => (i === offen ? item : x))).then(zu),
      onDelete: neu ? undefined : () => onChange(items.filter((_, i) => i !== offen)).then(zu),
    },
  };
}

interface DialogProps<T> {
  start: T;
  onSave: (item: T) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}

/** Einkünfte mit Gültigkeit: gilt von Monat (leer = schon immer) bis Monat (leer = unbefristet). */
function IncomeEditor({ lines, now, onChange }: { lines: IncomeLine[]; now: number; onChange: (lines: IncomeLine[]) => Promise<void> }) {
  const eintrag = useEintrag<IncomeLine>(lines, { person: "", kind: "lohn", amount: 0, valid_from: shiftMonth(monthToClose(new Date()), 1) }, onChange);
  return (
    <div className="es-gruppe">
      {lines.length > 0 && (
        <div className="es-karte">
          {lines.map((l, i) => (
            <Zeile key={i} icon="bi-person" titel={l.person || "Ohne Name"} text={`${KINDS.find(([k]) => k === l.kind)?.[1] ?? l.kind}, ${zeitraum(l)}`} rechts={eur(l.amount, true)} onClick={() => eintrag.oeffnen(i)} />
          ))}
        </div>
      )}
      <Neu text="Einkunft" onClick={eintrag.neu} />
      <p className="es-hinweis">Zählt gerade zusammen: {eur(now, true)} im Monat.</p>
      {eintrag.dialog && <IncomeDialog {...eintrag.dialog} />}
    </div>
  );
}

function IncomeDialog({ start, onSave, onDelete, onClose }: DialogProps<IncomeLine>) {
  const [line, setLine] = useState(start);
  const [amount, setAmount] = useState<number | null>(onDelete ? start.amount : null);
  const set = (patch: Partial<IncomeLine>) => setLine({ ...line, ...patch });
  return (
    <Formular title={onDelete ? "Einkunft" : "Neue Einkunft"} frage={`Einkunft „${start.person}“ löschen?`} gesperrt={amount === null} onClose={onClose} onSave={() => onSave({ ...line, amount: amount ?? 0 })} onDelete={onDelete}>
      <label className="field">
        <span>Wer</span>
        <input value={line.person} required onChange={(e) => set({ person: e.target.value })} />
      </label>
      <label className="field">
        <span>Art</span>
        <select value={line.kind} onChange={(e) => set({ kind: e.target.value })}>
          {KINDS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <AmountInput label="Betrag im Monat" value={amount} onChange={setAmount} />
      <label className="field">
        <span>Gültig ab, leer heißt schon immer</span>
        <input type="month" value={line.valid_from ?? ""} onChange={(e) => set({ valid_from: e.target.value || undefined })} />
      </label>
      <label className="field">
        <span>Gültig bis, leer heißt unbefristet</span>
        <input type="month" value={line.valid_to ?? ""} onChange={(e) => set({ valid_to: e.target.value || undefined })} />
      </label>
    </Formular>
  );
}

const GOAL_ACCOUNTS = ["quatschgeld", "urlaub", "elternzeit"];

/** Sachen, auf die wir sparen: Name, Preis und auf welchem Konto. Der Kontostand füllt sie von oben nach unten (domain.goals). */
function GoalsEditor({ items, onChange, onMove }: { items: Settings["goals"]; onChange: (items: Settings["goals"]) => Promise<void>; onMove: (items: Settings["goals"]) => void }) {
  const eintrag = useEintrag<Settings["goals"][number]>(items, { account: "quatschgeld", name: "", amount: 0 }, onChange);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    onMove(next);
  };
  const list = useRef<HTMLDivElement>(null);
  const moveRef = useRef(move);
  moveRef.current = move;
  useEffect(() => {
    if (!list.current) return;
    const sortable = Sortable.create(list.current, {
      animation: 160,
      draggable: ".goal-row",
      handle: ".goal-grip",
      ghostClass: "ghost",
      onEnd: ({ item, from, oldIndex, oldDraggableIndex, newDraggableIndex }) => {
        // DOM zurücksetzen, React zeichnet die neue Reihenfolge selbst
        item.remove();
        from.insertBefore(item, from.children[oldIndex ?? 0] ?? null);
        if (oldDraggableIndex !== newDraggableIndex) moveRef.current(oldDraggableIndex ?? 0, newDraggableIndex ?? 0);
      },
    });
    return () => sortable.destroy();
  }, []);
  return (
    <div className="es-gruppe">
      <div className={items.length > 0 ? "es-karte" : ""} ref={list}>
        {items.map((item, i) => (
          <div className="es-ziel goal-row" key={i}>
            <button
              type="button"
              className="goal-grip"
              aria-label={`${item.name || "Sparziel"} verschieben, Pfeiltasten hoch und runter`}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                move(i, i + (e.key === "ArrowUp" ? -1 : 1));
                const grips = list.current?.querySelectorAll<HTMLElement>(".goal-grip");
                grips?.[i + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
              }}
            >
              <i className="bi bi-grip-vertical" />
            </button>
            <Zeile titel={item.name || "Ohne Name"} text={accountLabel(item.account)} rechts={eur(item.amount, true)} onClick={() => eintrag.oeffnen(i)} />
          </div>
        ))}
      </div>
      <Neu text="Sparziel" onClick={eintrag.neu} />
      <p className="es-hinweis">Das oberste Ziel wird zuerst gefüllt. Am Griff ziehen ändert die Reihenfolge.</p>
      {eintrag.dialog && <GoalDialog {...eintrag.dialog} />}
    </div>
  );
}

function GoalDialog({ start, onSave, onDelete, onClose }: DialogProps<Settings["goals"][number]>) {
  const [name, setName] = useState(start.name);
  const [account, setAccount] = useState(start.account);
  const [amount, setAmount] = useState<number | null>(onDelete ? start.amount : null);
  return (
    <Formular title={onDelete ? "Sparziel" : "Neues Sparziel"} frage={`„${start.name}“ entfernen?`} gesperrt={amount === null} onClose={onClose} onSave={() => onSave({ account, name, amount: amount ?? 0 })} onDelete={onDelete}>
      <label className="field">
        <span>Wofür</span>
        <input value={name} required onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Konto</span>
        <select value={account} onChange={(e) => setAccount(e.target.value)}>
          {[...new Set([...GOAL_ACCOUNTS, start.account])].map((a) => (
            <option key={a} value={a}>
              {accountLabel(a)}
            </option>
          ))}
        </select>
      </label>
      <AmountInput label="Preis" value={amount} onChange={setAmount} />
    </Formular>
  );
}

function SonderpostenEditor({ items, onChange }: { items: Settings["sonderposten"]; onChange: (items: Settings["sonderposten"]) => Promise<void> }) {
  const eintrag = useEintrag<Settings["sonderposten"][number]>(items, { name: "", amount: 0 }, onChange);
  return (
    <div className="es-gruppe">
      <h2>Sonderposten</h2>
      {items.length > 0 && (
        <div className="es-karte">
          {items.map((item, i) => (
            <Zeile key={i} icon="bi-piggy-bank" titel={item.name} rechts={eur(item.amount, true)} onClick={() => eintrag.oeffnen(i)} />
          ))}
        </div>
      )}
      <Neu text="Sonderposten" onClick={eintrag.neu} />
      <p className="es-hinweis">Kommen zum Notgroschen dazu.</p>
      {eintrag.dialog && <SonderpostenDialog {...eintrag.dialog} />}
    </div>
  );
}

function SonderpostenDialog({ start, onSave, onDelete, onClose }: DialogProps<Settings["sonderposten"][number]>) {
  const [name, setName] = useState(start.name);
  const [amount, setAmount] = useState<number | null>(onDelete ? start.amount : null);
  return (
    <Formular title={onDelete ? "Sonderposten" : "Neuer Sonderposten"} frage={`„${start.name}“ entfernen?`} gesperrt={amount === null} onClose={onClose} onSave={() => onSave({ name, amount: amount ?? 0 })} onDelete={onDelete}>
      <label className="field">
        <span>Name</span>
        <input value={name} required onChange={(e) => setName(e.target.value)} />
      </label>
      <AmountInput label="Betrag" value={amount} onChange={setAmount} />
    </Formular>
  );
}

/** PIN ändern, ausschalten oder festlegen. Gilt für das Konto, also auf allen Geräten. */
function LockSetting({ api, status, setStatus }: { api: Api; status: PinStatus | null; setStatus: (status: PinStatus) => void }) {
  const [task, setTask] = useState<"aendern" | "aus" | null>(null);
  const [old, setOld] = useState<string>();
  const { error, run } = useAsync();
  const finish = (next: PinStatus) => {
    setStatus(next);
    setTask(null);
    setOld(undefined);
  };
  const verified = (pin: string) =>
    task === "aus" ? void run(async () => finish((await api.savePin(null, pin)).status)) : setOld(pin);

  if (status === "anmelden")
    return (
      <div className="lock-screen">
        <SignInAgain text="Die alte PIN gilt nicht mehr. Melde dich neu an, danach legst du eine neue fest." />
      </div>
    );
  if (task)
    return (
      <div className="lock-screen">
        {status === "an" && old === undefined ? (
          <EnterPin api={api} title={task === "aus" ? "PIN eingeben" : "Alte PIN eingeben"} onOk={verified} onStatus={finish} />
        ) : (
          <NewPin api={api} old={old} onDone={(r) => finish(r.status)} />
        )}
        <button type="button" className="pin-link" onClick={() => finish(status ?? "an")}>
          Abbrechen
        </button>
        {error && <p className="error small">{error}</p>}
      </div>
    );
  if (!status) return <p className="es-hinweis">Der Stand der PIN konnte nicht geladen werden.</p>;
  return (
    <Gruppe hinweis="Fragt nach der PIN, wenn Finanzen länger als fünf Minuten nicht offen war. Gilt auf allen Geräten.">
      <Schalter icon="bi-lock" titel="PIN" text={PIN_TEXT[status]} an={status === "an"} onChange={(an) => setTask(an ? "aendern" : "aus")} />
      {status === "an" && <Zeile icon="bi-pencil" titel="PIN ändern" onClick={() => setTask("aendern")} />}
    </Gruppe>
  );
}
