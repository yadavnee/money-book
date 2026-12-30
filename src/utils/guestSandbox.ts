import type { DashboardSnapshot, Transaction, TransactionType } from '../types';

function recomputeSnapshot(base: DashboardSnapshot, nextTransactions: Transaction[]): DashboardSnapshot {
  const today = base.today;
  const posted = nextTransactions.filter((t) => t.status === 'posted');

  const totalIncome = posted.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const totalExpense = posted.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const dailySpend = posted
    .filter((t) => t.type === 'expense' && t.occurred_at === today)
    .reduce((s, t) => s + t.amount, 0);

  const weekStartDate = new Date(`${today}T12:00:00Z`);
  weekStartDate.setUTCDate(weekStartDate.getUTCDate() - 6);
  const weekStart = weekStartDate.toISOString().slice(0, 10);
  const weeklySpend = posted
    .filter((t) => t.type === 'expense' && t.occurred_at >= weekStart && t.occurred_at <= today)
    .reduce((s, t) => s + t.amount, 0);
  const monthPrefix = today.slice(0, 7);
  const monthlySpend = posted
    .filter((t) => t.type === 'expense' && t.occurred_at.startsWith(monthPrefix))
    .reduce((s, t) => s + t.amount, 0);

  const categoryBreakdown = base.categories
    .map((cat) => {
      const catTxs = posted.filter((t) => t.category === cat.id);
      return {
        category: cat.id,
        type: cat.type,
        color: cat.color,
        clusterPos: cat.clusterPos,
        total: catTxs.reduce((s, t) => s + t.amount, 0),
        count: catTxs.length,
      };
    })
    .filter((c) => c.count > 0 || c.type === 'expense');

  const spendingTrend = base.spendingTrend.map((pt) => ({
    ...pt,
    expense: posted.filter((t) => t.type === 'expense' && t.occurred_at === pt.date).reduce((s, t) => s + t.amount, 0),
    income: posted.filter((t) => t.type === 'income' && t.occurred_at === pt.date).reduce((s, t) => s + t.amount, 0),
  }));

  const weeklyDays = base.weeklySummary.days.map((d) => {
    const dayTxs = posted.filter((t) => t.occurred_at === d.date);
    return {
      ...d,
      expense: dayTxs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0),
      income: dayTxs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0),
      count: dayTxs.length,
    };
  });

  const weeklyIncome = weeklyDays.reduce((s, d) => s + d.income, 0);

  return {
    ...base,
    transactions: nextTransactions,
    totals: {
      totalIncome,
      totalExpense,
      netBalance: totalIncome - totalExpense,
      dailySpend,
      weeklySpend,
      monthlySpend,
    },
    categoryBreakdown,
    spendingTrend,
    weeklySummary: {
      ...base.weeklySummary,
      expenseTotal: weeklySpend,
      incomeTotal: weeklyIncome,
      netCashflow: weeklyIncome - weeklySpend,
      days: weeklyDays,
    },
  };
}

export function guestSaveTransaction(
  snap: DashboardSnapshot,
  payload: {
    id?: number;
    type: TransactionType;
    amount: number;
    category: string;
    title: string;
    notes: string;
    occurred_at: string;
  }
): DashboardSnapshot {
  const nowIso = new Date().toISOString();
  let nextTransactions: Transaction[];
  let summary = '';
  let action = 'CREATE';

  if (payload.id) {
    action = 'UPDATE';
    nextTransactions = snap.transactions.map((t) =>
      t.id === payload.id
        ? { ...t, ...payload, updated_at: nowIso }
        : t
    );
    summary = `[Guest Preview] Updated "${payload.title}" (₹${payload.amount.toFixed(2)})`;
  } else {
    const nextId = Math.max(0, ...snap.transactions.map((t) => t.id)) + 1;
    const newTx: Transaction = {
      id: nextId,
      type: payload.type,
      amount: payload.amount,
      category: payload.category,
      title: payload.title,
      notes: payload.notes,
      occurred_at: payload.occurred_at,
      status: 'posted',
      recurring_id: null,
      goal_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    nextTransactions = [newTx, ...snap.transactions];
    summary = `[Guest Preview] Logged ${payload.type} "${payload.title}" (₹${payload.amount.toFixed(2)}) — sign in to save`;
  }

  const next = recomputeSnapshot(snap, nextTransactions);
  return {
    ...next,
    auditLog: [
      {
        id: Math.max(0, ...snap.auditLog.map((a) => a.id)) + 1,
        transaction_id: payload.id ?? nextTransactions[0]?.id ?? null,
        action,
        before_state: null,
        after_state: null,
        summary,
        checksum: 'guest-ephemeral',
        created_at: nowIso,
      },
      ...snap.auditLog,
    ],
  };
}

export function guestVoidTransaction(snap: DashboardSnapshot, tx: Transaction): DashboardSnapshot {
  const nextTransactions = snap.transactions.map((t) => (t.id === tx.id ? { ...t, status: 'voided' as const } : t));
  return recomputeSnapshot(snap, nextTransactions);
}

export function guestContributeGoal(snap: DashboardSnapshot, goalId: number, amount: number): DashboardSnapshot {
  const goal = snap.savingsGoals.find((g) => g.id === goalId);
  if (!goal) return snap;
  const nextGoals = snap.savingsGoals.map((g) => (g.id === goalId ? { ...g, current_amount: g.current_amount + amount } : g));
  const withTx = guestSaveTransaction(snap, {
    type: 'expense',
    amount,
    category: 'Savings Transfer',
    title: `Contribution: ${goal.name}`,
    notes: 'Guest preview (not saved)',
    occurred_at: snap.today,
  });
  return { ...withTx, savingsGoals: nextGoals };
}
