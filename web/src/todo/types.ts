/** Datenformen der To-Do-API (todo/backend, api.py). */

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
  notiz?: string | null;
  subtasks?: Subtask[];
  priorityLevel?: { id?: number | null; name?: string | null } | null;
}

/** PUT-Body: Felder der Aufgabe, dazu ein einzelner Unteraufgaben-Haken. */
export type TaskPatch = Partial<Task> & { subtaskDone?: { id: string; done: boolean } };

/** Heute Erledigtes (`GET /tasks/done`). */
export interface DoneItem {
  id: string;
  name: string;
  kontext?: Kontext;
}

export interface Notification {
  time: string;
  days: string;
  kind: string;
}

export interface Profile {
  vacationFrom?: string | null;
  vacationTo?: string | null;
  /** Ab wann Abend-To-dos auf Heute groß stehen, "HH:MM". */
  abendAb?: string;
  doneToday?: number;
  dailyLimit?: number;
  maxLimit?: number;
  budgetToday?: number;
  notifications?: Notification[];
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

/** Bücher (`buecher.py`): rating 1 bis 3 Herzen, 0 = abgebrochen. */
export interface BookHit {
  googleId: string;
  title: string;
  author: string;
  published?: string | null;
  cover?: string | null;
  genre?: string | null;
}

/** Buch einer anderen Person: liest sie gerade (at = angefangen) oder zuletzt beendet (rating, at = bewertet) */
export interface OtherBook extends Omit<BookHit, "googleId"> {
  id: string;
  sachbuch?: boolean;
  rating?: number;
  at?: string | null;
  /** liest bzw. las es nicht zum ersten Mal */
  again?: boolean;
}

/** Was eine andere Person gerade liest und zuletzt beendet hat; at > seen = Neues seit dem letzten Öffnen */
export interface BookFeed {
  id: string;
  name: string;
  reading: OtherBook[];
  last: OtherBook | null;
  /** Ihre Bewertung je gelesenem Titel */
  rated?: { title: string; rating: number; sachbuch?: boolean }[];
  at: string;
  seen: string;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  cover?: string | null;
  published?: string | null;
  status: "merk" | "lese" | "gelesen";
  rating?: number | null;
  year?: number | null;
  started?: string | null;
  finished?: string | null;
  /** Nachtrag ohne Start/Ende: Lesedauer in Tagen */
  days?: number | null;
  /** Jahr der Erstausgabe (Open Library) */
  firstYear?: number | null;
  genre?: string | null;
  /** Buch des Jahres, höchstens eins je Lesejahr */
  crown?: boolean;
  /** Sachbuch: Gehirne statt Herzen (DNB erkennt es, im Bewerten umschaltbar) */
  sachbuch?: boolean;
  /** Seitenzahl (DNB, sonst Google, sonst Open Library; im Buch-Menü änderbar) */
  pages?: number | null;
  /** Frühere Lesungen, älteste zuerst, ohne eigene Bewertung (eine je Buch); die aktuelle steht in den Feldern oben */
  reads?: BookRead[];
  /** Nur im Regal und Rückblick (readings): wievielte Lesung */
  n?: number;
}

export interface BookRead {
  year: number | null;
  started?: string | null;
  finished?: string | null;
  days?: number | null;
  crown?: boolean;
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
  /** YYYY-MM-DD */
  datum: string;
}

export interface GiftIdea {
  id: string;
  name: string;
  link: string;
  notiz: string;
  created: string;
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
  ideen: GiftIdea[];
}

/** Wiederkehrender Anlass: 2 Monate vorher entsteht ein To-do, fällig 1 Monat vorher. */
export interface GiftTermin {
  id: string;
  name: string;
  /** "MM-TT" oder "ostern" */
  regel: string;
  /** Personen-IDs */
  personen: string[];
  /** Nächstes Datum, YYYY-MM-DD */
  naechster: string;
}

export interface GiftData {
  personen: GiftPerson[];
  anlaesse: string[];
  mitglieder: { id: string; name: string }[];
  termine?: GiftTermin[];
}
