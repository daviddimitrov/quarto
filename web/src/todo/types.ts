/** Datenformen der To-Do-API (todo/backend, api.py). */

export type Kontext = "privat" | "arbeit";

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
  rhythm?: string | null;
  longTerm?: boolean;
  spontan?: boolean;
  evergreen?: boolean;
  notiz?: string | null;
  subtasks?: Subtask[];
  priorityLevel?: { id?: number | null; name?: string | null } | null;
}

/** Heute Erledigtes (`GET /tasks/done`). */
export interface DoneItem {
  id: string;
  name: string;
  kontext?: Kontext;
}

export interface Profile {
  vacationFrom?: string | null;
  vacationTo?: string | null;
  doneToday?: number;
  [key: string]: unknown;
}
