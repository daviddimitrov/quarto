/** Datenformen der To-Do-API (todo/backend, api.py). */

import type { Ort } from "./wetter";

export type Kontext = "privat" | "arbeit";

export type Tageszeit = "morgens" | "abends";

export interface Subtask {
  id: string;
  name: string;
  done: boolean;
}

export interface Task {
  id: string;
  name: string;
  kontext?: Kontext;
  today?: number;
  ordnung?: number | null;
  dueDate?: string | null;
  deadline?: string | null;
  duration?: number | null;
  /** Zahl-Rhythmen kommen von der API als Zahl (7), sonst Text („do“, „15.“, „eom“). */
  rhythm?: string | number | null;
  longTerm?: boolean;
  spontan?: boolean;
  evergreen?: boolean;
  /** Einmalig: von Hand nach „Diese Woche“ gezogen. */
  woche?: boolean;
  /** Farbe und Reihenfolge in Heute; fehlt = jederzeit. */
  tageszeit?: Tageszeit | null;
  /** Von Hand in Heute gezogen: steht unter dieser Aufgabe („oben“ = ganz oben). Gilt bis zur Nacht. */
  nach?: string | null;
  /** Serie ruht: nur in Alle unter „Inaktiv“, der Nachtlauf lässt sie aus. */
  inaktiv?: boolean;
  /** Geht nur zu Hause: ruht, solange man verreist ist. */
  zuhause?: boolean;
  /** Tag des letzten Abhakens einer Serie, fehlt bis zum ersten Mal. */
  zuletzt?: string | null;
  /** Ruht heute wegen Urlaub oder Reise, rechnet die API (`pausiert` in collect_today.py). */
  pausiert?: boolean;
  notiz?: string | null;
  subtasks?: Subtask[];
  priorityLevel?: { id?: number | null; name?: string | null } | null;
}

/** PUT-Body: Felder der Aufgabe, dazu ein einzelner Unteraufgaben-Haken. */
export type TaskPatch = Partial<Task> & { subtaskDone?: { id: string; done: boolean } };

/** Bestellung mit der offenen Frage „Behalten oder zurück?“. `geschaetzt`: Die Frist stand nicht in der Mail. */
export interface Bestellung {
  id: string;
  shop: string;
  betrag: number | null;
  bis: string;
  geschaetzt: boolean;
}

/** Heute Erledigtes (`GET /tasks/done`). */
export interface DoneItem {
  id: string;
  name: string;
  kontext?: Kontext;
  /** Die Aufgabe, wie sie wieder auf Heute käme. Fehlt, wenn man es nicht zurücknehmen kann. */
  task?: Task | null;
}

/** Mitteilungen: Schalter je Bereich, Uhrzeit am Morgen ("HH:MM") und Name des anderen. */
export interface PushEinstellungen {
  todo: boolean;
  einkauf: boolean;
  freizeit: boolean;
  morgens: string;
  name: string;
}

export interface Profile {
  vacationFrom?: string | null;
  vacationTo?: string | null;
  travelFrom?: string | null;
  travelTo?: string | null;
  /** Ab wann Abend-To-dos auf Heute groß stehen, "HH:MM". */
  abendAb?: string;
  /** Ort für das Wetter in „Morgen planen“ und „Planen“ */
  ort?: Ort | null;
  doneToday?: number;
  dailyLimit?: number;
  maxLimit?: number;
  budgetToday?: number;
  plantaConnected?: boolean;
  [key: string]: unknown;
}

/** Aufbruch: Plan, Vorlage aller bisherigen Schritte und welche üblicherweise vor einem Schritt kommen. */
export interface AufbruchStepTemplate {
  name: string;
  minutes?: number;
  fixed?: boolean;
}

export interface AufbruchStep {
  name: string;
  start: string;
  /** Feste Startzeit (etwa die Bahn) statt aus der Dauer gerechnet. */
  fixed?: boolean;
  minutes?: number;
}

export interface AufbruchPlan {
  date: string;
  arrival: string;
  steps: AufbruchStep[];
}

export interface AufbruchData {
  plan: AufbruchPlan | null;
  steps: AufbruchStepTemplate[];
  before: Record<string, string[]>;
}

/** Kino & TV (`media.py`). */
export interface Media {
  id: string;
  type: "movie" | "tv";
  tmdbId?: number;
  season?: number | null;
  title: string;
  poster?: string | null;
  releaseDate?: string | null;
  estimated?: boolean;
  where?: string | null;
  providers?: string[];
  watched?: boolean;
  available?: boolean;
  /** In der gemeinsamen Liste statt der eigenen */
  shared?: boolean;
  /** Eigene Bewertung: 1 bis 3 Herzen, 0 = abgebrochen, null = noch nicht bewertet */
  rating?: number | null;
  /** Schaujahr */
  year?: number | null;
  /** Herzen der anderen bei gemeinsam Geschautem */
  others?: { name: string; rating: number }[];
}

export interface MediaSearchResult {
  type: "movie" | "tv";
  tmdbId: number;
  title: string;
  year?: string | number | null;
  poster?: string | null;
}

export interface Season {
  season: number;
  airDate?: string | null;
  announced?: boolean;
}

/** Geschenke (`geschenke.py`): Ideen pro Person, für den ganzen Haushalt. */
export interface Verschenkt {
  anlass: string;
  /** YYYY, alte Einträge YYYY-MM-DD */
  datum: string;
  /** Kam gut an. Fehlt bei allem, was vor der Bewertung verschenkt wurde */
  gut?: boolean;
}

/** Event mit Tickets oder Gutschein, beides in einer Liste */
export interface DateEvent {
  id: string;
  name: string;
  art: "event" | "gutschein";
  /** YYYY-MM-DD: Tag des Events oder Ablauf. Leer nur bei Gutscheinen */
  datum: string;
  notiz: string;
  eingeloest: boolean;
}

export type DatePunkt = "paar" | "david_1" | "david_2" | "judith_1" | "judith_2";

/** Film aus Kino & TV, wer = Namen der Vormerkenden, leer = gemeinsame Liste */
export type DateFilm = Media & { wer: string[] };

export interface DateData {
  heute: string;
  /** Wer sich das Paar-Date ausdenkt */
  dran: string;
  punkte: Record<DatePunkt, boolean>;
  events: DateEvent[];
  /** Ungeschaute Kinofilme mit Termin aus Kino & TV. Fehlt im alten Cache */
  filme?: DateFilm[];
}

export interface RetroHerz {
  /** „Diesmal liegt mir nichts auf dem Herzen.“ */
  nichts: boolean;
  situation: string;
  gefuehle: string[];
  brauche: string;
  blick: string;
  anteil: string;
}

export interface RetroAntworten {
  /** 1 = weit weg bis 5 = ganz nah, 0 = noch nicht gewählt */
  naehe: number;
  worte: string[];
  dahinter: string;
  danke: { was: string; zeigt: string }[];
  moment: string;
  gelungen: string;
  herz: RetroHerz;
  wunsch: string;
}

export type RetroWunsch = "" | "ja" | "anders" | "nicht";

/** Stand des gemeinsamen Teils. Listen gelten je Person in der Reihenfolge von `personen`. */
export interface RetroGespraech {
  seite: number;
  /** Ende der Pause in Millisekunden, 0 = keine */
  pause: number;
  schritte: string[];
  wuensche: RetroWunsch[];
  /** Thema auf das nächste Mal verschoben */
  verschoben: boolean[];
}

export interface RetroPerson {
  name: string;
  ich: boolean;
  fertig: boolean;
  /** Vom anderen erst, wenn beide fertig sind */
  antworten: RetroAntworten | null;
}

export interface RetroRunde {
  nr: number;
  bereit: boolean;
  personen: RetroPerson[];
  gespraech: RetroGespraech;
}

export interface RetroFrueher {
  nr: number;
  datum: string;
  personen: { name: string; antworten: RetroAntworten }[];
  gespraech: RetroGespraech;
}

export interface RetroData {
  /** Abstand zwischen zwei Gesprächen */
  wochen: number;
  /** Tag, an dem die nächste öffnet, null solange eine läuft */
  naechste: string | null;
  runde: RetroRunde | null;
  /** Neueste zuerst */
  frueher: RetroFrueher[];
}

export interface GiftIdea {
  id: string;
  name: string;
  link: string;
  notiz: string;
  created: string;
  besorgt?: boolean;
  verschenkt: Verschenkt | null;
}

export interface GiftPerson {
  id: string;
  name: string;
  /** Nutzer-IDs, die diese Person nicht sehen (etwa wenn es um Geschenke für sie selbst geht). */
  hiddenFrom: string[];
  /** Wohnt weiter weg: je Anlass ein To-do „Geschenk an XY verschicken“, fällig 1 Woche vorher. */
  post?: boolean;
  /** Nur wer die Person angelegt hat, sieht sie. */
  privat?: boolean;
  /** Dieses Konto darf „Privat“ schalten. */
  eigen?: boolean;
  /** "MM-TT". Fehlt, wenn unbekannt */
  geburtstag?: string | null;
  ideen: GiftIdea[];
}

/** Was das Formular einer Person speichert. Konten mit Rolle schicken keinen Geburtstag. */
export type PersonFelder = Pick<GiftPerson, "name" | "post" | "privat" | "geburtstag"> & { hiddenFrom?: string[] };

/** Wiederkehrender Anlass: 2 Monate vorher entsteht ein To-do, fällig 1 Monat vorher. */
export interface GiftTermin {
  id: string;
  name: string;
  /** "MM-TT" oder "ostern" */
  regel: string;
  /** Personen-IDs */
  personen: string[];
  /** Geburtstag dieser Person. Geändert wird er bei der Person */
  geburtstag?: string | null;
  /** Nächstes Datum, YYYY-MM-DD */
  naechster: string;
}

export interface GiftData {
  personen: GiftPerson[];
  anlaesse: string[];
  mitglieder: { id: string; name: string }[];
  termine?: GiftTermin[];
}

/** „stand“ ist der Tag, an dem der Wert zuletzt eingetragen oder bestätigt wurde. */
export interface KindWert {
  wert: string;
  stand: string;
}

export interface Kind {
  id: string;
  name: string;
  /** YYYY-MM-DD oder leer */
  geburtstag: string;
  /** Noch nicht geboren, geburtstag ist der errechnete Termin. */
  erwartet: boolean;
  werte: Record<string, KindWert>;
  felder: Record<string, { titel: string; text: string }>;
}

export interface KindKontakt {
  id: string;
  rolle: string;
  name: string;
  adresse: string;
  telefon: string;
  website: string;
  /** IDs der Kinder, für die er gilt */
  kinder: string[];
}

export interface KinderData {
  heute: string;
  kinder: Kind[];
  kontakte: KindKontakt[];
}

/** Nur diese Angaben ändern. Leere Werte und Felder mit null werden entfernt. */
export interface KindPatch {
  name?: string;
  geburtstag?: string;
  erwartet?: boolean;
  werte?: Record<string, string>;
  felder?: Record<string, { titel: string; text: string } | null>;
}
