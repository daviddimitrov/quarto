import { accessToken, logout, type AppConfig } from "../auth";

export interface Contract {
  id: string;
  name: string;
  who: string;
  turnus: number;
  amount?: number;
  percent_of_income?: number;
  ends?: string;
  kind: "fix" | "saving" | "abo";
  active?: boolean;
  category?: string;
}

export const CATEGORIES = ["Wohnen", "Kinder", "Versicherungen", "Mobilität & Handy", "Abos", "Sparraten", "Sonstiges"];

export interface AboItem {
  id: string;
  name: string;
  monthly: number;
  check?: "keep" | "cancelled" | null;
}

export interface IncomeLine {
  person: string;
  kind: string;
  amount: number;
  valid_from?: string;
  valid_to?: string;
}

export interface Debt {
  id: string;
  person: string;
  reason?: string;
  /** Was noch offen ist. */
  amount: number;
  /** Summe der Teilzahlungen bisher. */
  paid?: number;
  direction: "owed_to_us" | "we_owe";
  date?: string;
  settled?: boolean;
}

export interface Goal {
  account: string;
  name: string;
  soll: number;
  haben: number;
  missing: number;
  per_month?: number | null;
  eta?: string | null;
}

export interface Accuracy {
  name: string;
  months: number;
  in_budget: number;
  avg_rest: number;
}

export interface StatsView {
  wealth: { month: string; balances: Record<string, number> }[];
  categories: { category: string; monthly: number }[];
  fixed_total: number;
  accuracy: Accuracy[];
  accuracy_from: string | null;
  shift: { from: string; to: string; amount: number } | null;
}

export interface MonthResult {
  month: string;
  life_budget: number;
  fun_budget: number;
  budget_total: number;
  life: number;
  fun: number;
  bilanz: number;
}

export interface YearView {
  year: string;
  yearly_only: boolean;
  months: number;
  partial: boolean;
  total_bilanz: number;
  transferred: number;
  in_budget: number;
  streak: number;
  best: MonthResult | null;
  worst: MonthResult | null;
  avg_life: number | null;
  avg_fun: number | null;
  wealth_start: number | null;
  wealth_end: number | null;
  wealth_plus: number | null;
  prev_wealth_plus: number | null;
  hohe_kante_plus: number | null;
  etf_plus: number | null;
  results: MonthResult[];
}

export interface Overview {
  today: string;
  action: { kind: "close" | "check_up" | "none"; month: string; done?: number; total?: number };
  year_review?: string | null;
  income_total: number;
  fixed_costs: number;
  budget: Budget | null;
  plus_per_month: number;
  wealth: { period: string; alles: number; delta?: number } | null;
  savings: Record<string, number>;
  goals: Goal[];
  debts: { owed_to_us: number; we_owe: number; net: number };
  ending_soon: { id: string; name: string; ends: string }[];
  abos: AboItem[];
  check_up: CheckUpView | null;
}

export interface Settings {
  income: IncomeLine[];
  hohe_kante_months: number;
  sonderposten: { name: string; amount: number }[];
  split_rules: { valid_from: string; shares: Record<string, number> }[];
  goals: { account: string; name: string; amount: number }[];
  accounts: { id: string; name: string; bank?: string }[];
}

export interface Budget {
  valid_from: string;
  life: number;
  fun: number;
  total?: number;
}

export interface MonthRecord {
  month: string;
  life_spent?: number;
  fun_spent?: number;
  budget_total?: number;
  balances?: Record<string, number>;
  steps?: Record<string, boolean>;
  abo_checks?: Record<string, "keep" | "cancelled">;
}

export interface State {
  settings: Settings;
  contracts: Contract[];
  budgets: Budget[];
  months: Record<string, MonthRecord>;
  debts: Debt[];
}

export interface CloseView {
  month: string;
  steps: { key: string; label: string; done: boolean }[];
  budget: Budget | null;
  spent: { life: number | null; fun: number | null };
  result: { life_rest: number; fun_rest: number; bilanz: number; transfers: Record<string, number> } | null;
  balances: Record<string, number>;
  previous_balances: Record<string, number>;
  goals: Goal[];
  etf_transfer: number | null;
  income_total: number;
  fixed_costs: number;
  limit: number;
  planned_budget: Budget | null;
  planned_for: string;
  cut_options: { key: string; label: string; life: number; fun: number }[];
  ending_soon: string[];
  abos: AboItem[];
  delta: { balances: Record<string, number>; deltas: Record<string, number>; konten: number; alles: number } | null;
}

export interface CheckUpView {
  month: string;
  date: string;
  days_left: number;
  month_share_left: number;
  lines: { name: string; budget: number; rest: number; per_day: number; share_left: number; on_track: boolean }[];
}

export interface DeltaRow {
  period: string;
  balances: Record<string, number>;
  deltas: Record<string, number>;
  konten: number;
  alles: number;
}

export interface HistoryView {
  month: DeltaRow[];
  quarter: DeltaRow[];
  year: DeltaRow[];
  spent: { month: string; life: number; fun: number }[];
  averages: { year: string; life: number; fun: number };
}

export interface DocumentItem {
  key: string;
  size: number;
  url: string;
}

/** an: PIN eingeben, aus: keine Sperre, neu: PIN festlegen, anmelden: erst neu anmelden (haushalt/pin.py) */
export type PinStatus = "an" | "aus" | "neu" | "anmelden";

export interface PinResult {
  ok: boolean;
  status: PinStatus;
  left?: number;
}

export class Api {
  constructor(readonly config: AppConfig) {}

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const send = (token: string) =>
      fetch(`/api/finanzen${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const token = await accessToken(this.config);
    if (!token) {
      logout();
      throw new Error("Anmeldung erforderlich");
    }
    let res = await send(token);
    if (res.status === 401) {
      // Einmal erneuern und wiederholen, erst dann zurück zum Login
      const fresh = await accessToken(this.config, { force: true });
      if (fresh) res = await send(fresh);
      if (!fresh || res.status === 401) {
        logout();
        throw new Error("Anmeldung abgelaufen");
      }
    }
    const data = await res.json().catch(() => ({}));
    // API Gateway und CloudFront antworten mit "message" statt "error"
    if (!res.ok) throw new Error(`${data.error ?? data.message ?? "Fehler"} (${res.status} bei ${method} ${path})`);
    return data as T;
  }

  state = () => this.request<State>("GET", "/state");
  close = (month: string) => this.request<CloseView>("GET", `/months/${month}/close`);
  history = () => this.request<HistoryView>("GET", "/history");
  saveMonth = (month: string, patch: Partial<MonthRecord>) => this.request<MonthRecord>("PUT", `/months/${month}`, patch);
  saveContract = (c: Contract) => this.request<Contract>("PUT", `/contracts/${c.id}`, c);
  deleteContract = (id: string) => this.request<unknown>("DELETE", `/contracts/${id}`);
  saveBudget = (month: string, life: number, fun: number) =>
    this.request<Budget>("PUT", `/budgets/${month}`, { life, fun });
  saveSettings = (s: Settings) => this.request<Settings>("PUT", "/settings", s);
  checkUp = (life_rest: number, fun_rest: number) => this.request<CheckUpView>("POST", "/check-up", { life_rest, fun_rest });
  documents = () => this.request<DocumentItem[]>("GET", "/documents");
  stats = () => this.request<StatsView>("GET", "/stats");
  years = () => this.request<string[]>("GET", "/years");
  year = (year: number) => this.request<YearView>("GET", `/year/${year}`);
  overview = () => this.request<Overview>("GET", "/overview");
  saveDebt = (d: Debt) => this.request<Debt>("PUT", `/debts/${d.id}`, d);
  deleteDebt = (id: string) => this.request<unknown>("DELETE", `/debts/${id}`);
  pin = () => this.request<{ status: PinStatus }>("GET", "/pin");
  checkPin = (pin: string) => this.request<PinResult>("POST", "/pin/check", { pin });
  forgotPin = () => this.request<unknown>("POST", "/pin/forgot");
  /** Festlegen oder ändern, mit null ausschalten. */
  savePin = (pin: string | null, old?: string) => this.request<PinResult>("PUT", "/pin", { pin, old });

  async upload(month: string, file: File): Promise<void> {
    const { upload_url } = await this.request<{ upload_url: string }>("POST", "/documents", {
      month,
      filename: file.name,
    });
    const res = await fetch(upload_url, { method: "PUT", headers: { "content-type": "application/pdf" }, body: file });
    if (!res.ok) throw new Error(`Upload fehlgeschlagen (${res.status})`);
  }
}

export const ACCOUNT_LABELS: Record<string, string> = {
  etf: "ETF",
  hohe_kante: "Hohe Kante",
  urlaub: "Urlaub",
  quatschgeld: "Quatschgeld",
  elternzeit: "Elternzeit",
  rosa: "Rosa",
  giro: "Giro",
};

export const accountLabel = (id: string) => ACCOUNT_LABELS[id] ?? id;
