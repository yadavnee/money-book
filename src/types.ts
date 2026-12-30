export type TransactionType = 'income' | 'expense';

export interface CategoryMeta {
  id: string;
  type: TransactionType;
  color: string;
  clusterPos: [number, number, number];
}

export interface Transaction {
  id: number;
  type: TransactionType;
  amount: number;
  category: string;
  title: string;
  notes: string;
  occurred_at: string;
  status: 'posted' | 'voided';
  recurring_id: number | null;
  goal_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AuditLogEntry {
  id: number;
  transaction_id: number | null;
  action: string;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  summary: string;
  checksum: string;
  created_at: string;
}

export interface BudgetSettings {
  id: number;
  daily_limit: number;
  weekly_limit: number;
  monthly_limit: number;
  warning_threshold_pct: number;
  alarm_threshold_pct: number;
  category_limits: Record<string, number>;
  last_daily_check_at: string | null;
  updated_at: string;
}

export interface WeeklySummaryDay {
  date: string;
  label: string;
  expense: number;
  income: number;
  count: number;
}

export interface WeeklySummary {
  periodStart: string;
  periodEnd: string;
  expenseTotal: number;
  incomeTotal: number;
  netCashflow: number;
  previousExpenseTotal: number;
  previousIncomeTotal: number;
  expenseDeltaPct: number;
  transactionCount: number;
  days: WeeklySummaryDay[];
}

export interface CategoryBreakdownItem {
  category: string;
  type: TransactionType;
  color: string;
  clusterPos: [number, number, number];
  total: number;
  count: number;
}

export interface SpendingTrendPoint {
  date: string;
  shortDate: string;
  expense: number;
  income: number;
  dailyLimit: number;
}

export interface RecurringPayment {
  id: number;
  title: string;
  amount: number;
  category: string;
  cadence: 'weekly' | 'monthly' | 'yearly';
  next_due_date: string;
  alert_days_before: number;
  active: number;
  last_paid_at: string | null;
  days_until_due: number;
}

export interface SavingsGoal {
  id: number;
  name: string;
  target_amount: number;
  current_amount: number;
  target_date: string | null;
  color: string;
  icon: string;
  created_at: string;
  updated_at: string;
}

export interface AlertItem {
  id: number;
  kind: string;
  severity: 'info' | 'warning' | 'alarm' | 'celebration';
  title: string;
  message: string;
  acknowledged: number;
  created_at: string;
}

export interface BadgeDef {
  id: string;
  name: string;
  description: string;
  tier: string;
}

export interface HabitState {
  current_streak: number;
  longest_streak: number;
  three_day_counter: number;
  total_logged_days: number;
  last_logged_date: string | null;
  logged_dates: string[];
  unlocked_badges: string[];
  selected_avatar: string;
  selected_theme: string;
  xp: number;
  cycle_progress: number;
  badge_catalog: BadgeDef[];
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  provider: 'password' | 'google';
  picture: string | null;
}

export interface FxQuote {
  pair: string;
  rate: number;
  unit: string;
  deltaLabel: string;
  history?: number[];
  changePct?: number;
}

export interface IndiaNewsItem {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  category: string;
  publishedAt: string;
}

export interface IndiaNewsPayload {
  fx: {
    provider: string;
    updatedAt: string;
    quotes: FxQuote[];
  };
  articles: IndiaNewsItem[];
  fetchedAt: string;
  live: boolean;
  cached?: boolean;
}

export interface DashboardSnapshot {
  authenticated?: boolean;
  user?: AuthUser | null;
  today: string;
  totals: {
    totalIncome: number;
    totalExpense: number;
    netBalance: number;
    dailySpend: number;
    weeklySpend: number;
    monthlySpend: number;
  };
  budget: BudgetSettings;
  weeklySummary: WeeklySummary;
  categoryBreakdown: CategoryBreakdownItem[];
  spendingTrend: SpendingTrendPoint[];
  transactions: Transaction[];
  recurringPayments: RecurringPayment[];
  savingsGoals: SavingsGoal[];
  alerts: AlertItem[];
  auditLog: AuditLogEntry[];
  auditChainStatus: { valid: boolean; count: number; brokenAtId?: number };
  habits: HabitState;
  categories: CategoryMeta[];
}

export interface ThemeConfig {
  id: string;
  name: string;
  subtitle: string;
  minXp: number;
  accent: string;
  accentSecondary: string;
  bgDeep: string;
  gridColor: string;
  fogColor: string;
}

export const THEMES: ThemeConfig[] = [
  {
    id: 'aurora-calm',
    name: 'Obsidian Cobalt',
    subtitle: 'Deep graphite with muted cobalt accents',
    minXp: 0,
    accent: '#7aa2d4',
    accentSecondary: '#69ad8d',
    bgDeep: '#090b10',
    gridColor: '#1c2331',
    fogColor: '#090b10',
  },
  {
    id: 'solaris-ember',
    name: 'Saffron Charcoal',
    subtitle: 'Warm charcoal with brushed saffron-copper',
    minXp: 0,
    accent: '#d99052',
    accentSecondary: '#c9b16d',
    bgDeep: '#0f0c0a',
    gridColor: '#2d231d',
    fogColor: '#0f0c0a',
  },
  {
    id: 'midnight-observatory',
    name: 'Peacock Slate',
    subtitle: 'Deep ink canvas with muted teal & mineral plum',
    minXp: 0,
    accent: '#5fb3b3',
    accentSecondary: '#a389c9',
    bgDeep: '#090c11',
    gridColor: '#1d2830',
    fogColor: '#090c11',
  },
  {
    id: 'crimson-guild',
    name: 'Sindoor Ink',
    subtitle: 'Obsidian slate with warm terracotta-crimson',
    minXp: 0,
    accent: '#d46e6e',
    accentSecondary: '#d49a5a',
    bgDeep: '#0d090b',
    gridColor: '#2c1d21',
    fogColor: '#0d090b',
  },
  {
    id: 'emerald-mint',
    name: 'Sage Graphite',
    subtitle: 'Dark basalt with calm botanical sage',
    minXp: 0,
    accent: '#63b38b',
    accentSecondary: '#7aa2d4',
    bgDeep: '#080c0a',
    gridColor: '#192922',
    fogColor: '#080c0a',
  },
];
