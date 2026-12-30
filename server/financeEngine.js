import { CATEGORIES, appendAuditLog, getNextId, userFilter, verifyAuditChain } from './db.js';

export const BADGE_CATALOG = [
  {
    id: 'first-spark',
    name: 'First Spark',
    description: 'Logged your first financial entry into the spatial ledger.',
    tier: 'starter',
  },
  {
    id: 'three-day-rhythm',
    name: '3-Day Rhythm',
    description: 'Logged entries 3 days in a row, activating your consistency counter.',
    tier: 'bronze',
  },
  {
    id: 'seven-day-orbit',
    name: '7-Day Orbit',
    description: 'Maintained a calm 7-day logging rhythm.',
    tier: 'silver',
  },
  {
    id: 'under-budget-week',
    name: 'Steady Pace',
    description: 'Kept weekly spending peacefully under your target weekly budget.',
    tier: 'gold',
  },
  {
    id: 'goal-builder',
    name: 'Goal Cultivator',
    description: 'Funded a savings goal beyond 50% of its target.',
    tier: 'silver',
  },
  {
    id: 'ledger-guardian',
    name: 'Ledger Guardian',
    description: 'Completed 15+ verified entries in the auditable transaction log.',
    tier: 'gold',
  },
];

function toDateOnly(d) {
  if (typeof d === 'string') return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function addDays(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function diffDays(dateA, dateB) {
  const [ya, ma, da] = dateA.split('-').map(Number);
  const [yb, mb, db] = dateB.split('-').map(Number);
  const a = Date.UTC(ya, ma - 1, da);
  const b = Date.UTC(yb, mb - 1, db);
  return Math.round((b - a) / 86400000);
}

function computeStreakFromDates(sortedUniqueDates, todayStr) {
  if (sortedUniqueDates.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < sortedUniqueDates.length; i++) {
    const gap = diffDays(sortedUniqueDates[i - 1], sortedUniqueDates[i]);
    if (gap === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else if (gap > 1) {
      run = 1;
    }
  }

  const latest = sortedUniqueDates[sortedUniqueDates.length - 1];
  const daysSinceLatest = diffDays(latest, todayStr);
  let current = 0;
  if (daysSinceLatest <= 1) {
    current = 1;
    for (let i = sortedUniqueDates.length - 1; i > 0; i--) {
      if (diffDays(sortedUniqueDates[i - 1], sortedUniqueDates[i]) === 1) {
        current += 1;
      } else {
        break;
      }
    }
  }

  return { currentStreak: current, longestStreak: longest };
}

async function ensureHabitRow(db, nowIso, userId = 'guest') {
  let row = await db.collection('habit_state').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } });
  if (!row) {
    row = {
      id: 1,
      user_id: userId,
      current_streak: 0,
      longest_streak: 0,
      three_day_counter: 0,
      total_logged_days: 0,
      last_logged_date: null,
      logged_dates: [],
      unlocked_badges: [],
      selected_avatar: 'astral-seed',
      selected_theme: 'aurora-calm',
      xp: 0,
      updated_at: nowIso,
    };
    await db.collection('habit_state').insertOne({ ...row });
  }
  return row;
}

async function insertAlertIfNew(db, { kind, severity, title, message, dedupeKey, userId = 'guest' }) {
  if (dedupeKey) {
    const existing = await db
      .collection('alerts')
      .findOne({ ...userFilter(userId), dedupe_key: dedupeKey }, { projection: { id: 1 } });
    if (existing) return null;
  }
  const createdAt = new Date().toISOString();
  const id = await getNextId(db, 'alerts', userId);
  const doc = {
    id,
    user_id: userId,
    kind,
    severity,
    title,
    message,
    dedupe_key: dedupeKey ?? null,
    acknowledged: 0,
    created_at: createdAt,
  };
  await db.collection('alerts').insertOne({ ...doc });
  return doc;
}

export async function evaluateBadgesAndMilestones(db, referenceNow = new Date(), userId = 'guest') {
  const nowIso = referenceNow.toISOString();
  const habit = await ensureHabitRow(db, nowIso, userId);
  const unlocked = new Set(habit.unlocked_badges || []);

  const postedCount = await db.collection('transactions').countDocuments({ ...userFilter(userId), status: 'posted' });
  if (postedCount >= 1) unlocked.add('first-spark');
  if (postedCount >= 15) unlocked.add('ledger-guardian');
  if (habit.three_day_counter >= 1 || habit.longest_streak >= 3) unlocked.add('three-day-rhythm');
  if (habit.longest_streak >= 7) unlocked.add('seven-day-orbit');

  const goals = await db.collection('savings_goals').find(userFilter(userId), { projection: { _id: 0 } }).toArray();
  if (goals.some((g) => g.current_amount >= g.target_amount * 0.5)) {
    unlocked.add('goal-builder');
  }

  const budget = await db.collection('budget_settings').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } });
  if (budget) {
    const todayStr = toDateOnly(referenceNow);
    const weekStart = addDays(todayStr, -6);
    const agg = await db
      .collection('transactions')
      .aggregate([
        {
          $match: {
            ...userFilter(userId),
            status: 'posted',
            type: 'expense',
            occurred_at: { $gte: weekStart, $lte: todayStr },
          },
        },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ])
      .toArray();
    const weekSpend = agg[0]?.total || 0;
    if (postedCount >= 3 && weekSpend > 0 && weekSpend <= budget.weekly_limit) {
      unlocked.add('under-budget-week');
    }
  }

  const nextBadges = Array.from(unlocked);
  await db
    .collection('habit_state')
    .updateOne({ ...userFilter(userId), id: 1 }, { $set: { unlocked_badges: nextBadges, updated_at: nowIso } });
  return nextBadges;
}

export async function updateHabitOnLog(db, occurredDateStr, referenceNow = new Date(), userId = 'guest') {
  const nowIso = referenceNow.toISOString();
  const todayStr = toDateOnly(referenceNow);
  const dateKey = toDateOnly(occurredDateStr || todayStr);
  const habit = await ensureHabitRow(db, nowIso, userId);

  const datesSet = new Set(habit.logged_dates || []);
  const isNewDay = !datesSet.has(dateKey);
  datesSet.add(dateKey);
  const sortedDates = Array.from(datesSet).sort();

  const { currentStreak, longestStreak } = computeStreakFromDates(sortedDates, todayStr);
  let threeDayCounter = habit.three_day_counter;
  let xp = habit.xp + (isNewDay ? 35 : 10);

  if (isNewDay && currentStreak > 0 && currentStreak % 3 === 0) {
    threeDayCounter += 1;
    xp += 75;
    await appendAuditLog(db, {
      userId,
      action: 'STREAK_MILESTONE',
      afterState: { currentStreak, threeDayCounter },
      summary: `3-Day Consistency Counter incremented to ${threeDayCounter} (${currentStreak}-day streak!)`,
    });
    await insertAlertIfNew(db, {
      userId,
      kind: 'milestone',
      severity: 'celebration',
      title: `3-Day Consistency Milestone #${threeDayCounter}`,
      message: `Calm momentum! You logged entries ${currentStreak} days in a row (+75 XP).`,
      dedupeKey: `streak3:${dateKey}:${threeDayCounter}`,
    });
  }

  const finalLongest = Math.max(habit.longest_streak, longestStreak);
  await db.collection('habit_state').updateOne(
    { ...userFilter(userId), id: 1 },
    {
      $set: {
        current_streak: currentStreak,
        longest_streak: finalLongest,
        three_day_counter: threeDayCounter,
        total_logged_days: sortedDates.length,
        last_logged_date: sortedDates[sortedDates.length - 1] ?? null,
        logged_dates: sortedDates,
        xp,
        updated_at: nowIso,
      },
    }
  );

  await evaluateBadgesAndMilestones(db, referenceNow, userId);
  return db.collection('habit_state').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } });
}

export async function runDailyBudgetCheck(db, referenceNow = new Date(), { recordAudit = true, userId = 'guest' } = {}) {
  const nowIso = referenceNow.toISOString();
  const todayStr = toDateOnly(referenceNow);
  const weekStart = addDays(todayStr, -6);
  const monthPrefix = todayStr.slice(0, 7);

  let budget = await db.collection('budget_settings').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } });
  if (!budget) {
    budget = {
      id: 1,
      user_id: userId,
      daily_limit: 950,
      weekly_limit: 5800,
      monthly_limit: 24000,
      warning_threshold_pct: 80,
      alarm_threshold_pct: 95,
      category_limits: {},
      last_daily_check_at: nowIso,
      updated_at: nowIso,
    };
    await db.collection('budget_settings').insertOne({ ...budget });
  }

  const postedExpenses = await db
    .collection('transactions')
    .find({ ...userFilter(userId), status: 'posted', type: 'expense' }, { projection: { _id: 0, amount: 1, occurred_at: 1 } })
    .toArray();

  const dailySpend = postedExpenses
    .filter((t) => t.occurred_at === todayStr)
    .reduce((sum, t) => sum + t.amount, 0);
  const weeklySpend = postedExpenses
    .filter((t) => t.occurred_at >= weekStart && t.occurred_at <= todayStr)
    .reduce((sum, t) => sum + t.amount, 0);
  const monthlySpend = postedExpenses
    .filter((t) => t.occurred_at.startsWith(monthPrefix))
    .reduce((sum, t) => sum + t.amount, 0);

  const dailyPct = budget.daily_limit > 0 ? (dailySpend / budget.daily_limit) * 100 : 0;
  const weeklyPct = budget.weekly_limit > 0 ? (weeklySpend / budget.weekly_limit) * 100 : 0;
  const monthlyPct = budget.monthly_limit > 0 ? (monthlySpend / budget.monthly_limit) * 100 : 0;

  const createdAlerts = [];

  const checkWindow = async (label, spend, limit, pct) => {
    if (limit <= 0) return;
    if (pct >= budget.alarm_threshold_pct) {
      const alert = await insertAlertIfNew(db, {
        userId,
        kind: 'budget_alarm',
        severity: 'alarm',
        title: `${label} Budget Limit Alert (${pct.toFixed(0)}%)`,
        message: `${label} spending is ₹${spend.toFixed(2)} of your ₹${limit.toFixed(2)} target. Pause non-essential spend to protect your pace.`,
        dedupeKey: `alarm:${label}:${todayStr}:${Math.floor(pct / 5)}`,
      });
      if (alert) createdAlerts.push(alert);
    } else if (pct >= budget.warning_threshold_pct) {
      const alert = await insertAlertIfNew(db, {
        userId,
        kind: 'budget_warning',
        severity: 'warning',
        title: `${label} Pace Check (${pct.toFixed(0)}%)`,
        message: `You've used ₹${spend.toFixed(2)} of your ₹${limit.toFixed(2)} ${label.toLowerCase()} target.`,
        dedupeKey: `warn:${label}:${todayStr}:${Math.floor(pct / 5)}`,
      });
      if (alert) createdAlerts.push(alert);
    }
  };

  await checkWindow('Daily', dailySpend, budget.daily_limit, dailyPct);
  await checkWindow('Weekly', weeklySpend, budget.weekly_limit, weeklyPct);
  await checkWindow('Monthly', monthlySpend, budget.monthly_limit, monthlyPct);

  const recurring = await db
    .collection('recurring_payments')
    .find({ ...userFilter(userId), active: 1 }, { projection: { _id: 0 } })
    .toArray();
  for (const item of recurring) {
    const daysUntil = diffDays(todayStr, item.next_due_date);
    if (daysUntil <= item.alert_days_before) {
      const dueText =
        daysUntil < 0
          ? `${Math.abs(daysUntil)} day(s) overdue`
          : daysUntil === 0
            ? 'due today'
            : `due in ${daysUntil} day(s)`;
      const alert = await insertAlertIfNew(db, {
        userId,
        kind: 'recurring_due',
        severity: daysUntil <= 1 ? 'alarm' : 'warning',
        title: `Upcoming Payment: ${item.title}`,
        message: `₹${item.amount.toFixed(2)} (${item.category}) is ${dueText} on ${item.next_due_date}.`,
        dedupeKey: `rec:${item.id}:${item.next_due_date}:${todayStr}`,
      });
      if (alert) createdAlerts.push(alert);
    }
  }

  await db
    .collection('budget_settings')
    .updateOne({ ...userFilter(userId), id: 1 }, { $set: { last_daily_check_at: nowIso, updated_at: nowIso } });

  if (recordAudit) {
    await appendAuditLog(db, {
      userId,
      action: 'BUDGET_CHECK',
      afterState: {
        dailySpend,
        dailyLimit: budget.daily_limit,
        dailyPct: Number(dailyPct.toFixed(1)),
        weeklySpend,
        weeklyLimit: budget.weekly_limit,
        monthlySpend,
        monthlyLimit: budget.monthly_limit,
        alertsTriggered: createdAlerts.length,
      },
      summary: `Daily budget check: ₹${dailySpend.toFixed(2)}/₹${budget.daily_limit.toFixed(2)} today (${dailyPct.toFixed(0)}%), ₹${weeklySpend.toFixed(2)}/₹${budget.weekly_limit.toFixed(2)} this week.`,
    });
  }

  return {
    checkedAt: nowIso,
    daily: { spend: dailySpend, limit: budget.daily_limit, pct: dailyPct },
    weekly: { spend: weeklySpend, limit: budget.weekly_limit, pct: weeklyPct },
    monthly: { spend: monthlySpend, limit: budget.monthly_limit, pct: monthlyPct },
    alertsTriggered: createdAlerts,
  };
}

export async function getWeeklySummary(db, referenceNow = new Date(), userId = 'guest') {
  const todayStr = toDateOnly(referenceNow);
  const currentStart = addDays(todayStr, -6);
  const prevEnd = addDays(currentStart, -1);
  const prevStart = addDays(prevEnd, -6);

  const [currentRows, prevRows] = await Promise.all([
    db
      .collection('transactions')
      .find(
        { ...userFilter(userId), status: 'posted', occurred_at: { $gte: currentStart, $lte: todayStr } },
        { projection: { _id: 0 } }
      )
      .toArray(),
    db
      .collection('transactions')
      .find(
        { ...userFilter(userId), status: 'posted', occurred_at: { $gte: prevStart, $lte: prevEnd } },
        { projection: { _id: 0 } }
      )
      .toArray(),
  ]);

  const sumByType = (rows, type) =>
    rows.filter((r) => r.type === type).reduce((acc, r) => acc + r.amount, 0);

  const currentExpense = sumByType(currentRows, 'expense');
  const currentIncome = sumByType(currentRows, 'income');
  const prevExpense = sumByType(prevRows, 'expense');
  const prevIncome = sumByType(prevRows, 'income');

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(todayStr, -i);
    const dayRows = currentRows.filter((r) => r.occurred_at === d);
    days.push({
      date: d,
      label: new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      expense: sumByType(dayRows, 'expense'),
      income: sumByType(dayRows, 'income'),
      count: dayRows.length,
    });
  }

  const deltaPct = prevExpense > 0 ? ((currentExpense - prevExpense) / prevExpense) * 100 : 0;

  return {
    periodStart: currentStart,
    periodEnd: todayStr,
    expenseTotal: currentExpense,
    incomeTotal: currentIncome,
    netCashflow: currentIncome - currentExpense,
    previousExpenseTotal: prevExpense,
    previousIncomeTotal: prevIncome,
    expenseDeltaPct: deltaPct,
    transactionCount: currentRows.length,
    days,
  };
}

export async function getDashboardSnapshot(db, referenceNow = new Date(), userId = 'guest') {
  const nowIso = referenceNow.toISOString();
  const todayStr = toDateOnly(referenceNow);
  const weekStart = addDays(todayStr, -6);
  const monthPrefix = todayStr.slice(0, 7);

  const [
    transactions,
    budget,
    recurringRaw,
    savingsGoals,
    alerts,
    auditLog,
    auditChainStatus,
    habitRow,
    weeklySummary,
  ] = await Promise.all([
    db.collection('transactions').find(userFilter(userId), { projection: { _id: 0 } }).sort({ occurred_at: -1, id: -1 }).toArray(),
    db.collection('budget_settings').findOne({ ...userFilter(userId), id: 1 }, { projection: { _id: 0 } }),
    db.collection('recurring_payments').find({ ...userFilter(userId), active: 1 }, { projection: { _id: 0 } }).sort({ next_due_date: 1 }).toArray(),
    db.collection('savings_goals').find(userFilter(userId), { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
    db.collection('alerts').find(userFilter(userId), { projection: { _id: 0 } }).sort({ acknowledged: 1, id: -1 }).limit(30).toArray(),
    db.collection('transaction_audit_log').find(userFilter(userId), { projection: { _id: 0 } }).sort({ id: -1 }).limit(60).toArray(),
    verifyAuditChain(db, userId),
    ensureHabitRow(db, nowIso, userId),
    getWeeklySummary(db, referenceNow, userId),
  ]);

  const posted = transactions.filter((t) => t.status === 'posted');

  const dailySpend = posted
    .filter((t) => t.type === 'expense' && t.occurred_at === todayStr)
    .reduce((sum, t) => sum + t.amount, 0);
  const weeklySpend = posted
    .filter((t) => t.type === 'expense' && t.occurred_at >= weekStart && t.occurred_at <= todayStr)
    .reduce((sum, t) => sum + t.amount, 0);
  const monthlySpend = posted
    .filter((t) => t.type === 'expense' && t.occurred_at.startsWith(monthPrefix))
    .reduce((sum, t) => sum + t.amount, 0);

  const totalIncome = posted.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const totalExpense = posted.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);

  const categoryTotalsMap = new Map();
  for (const cat of CATEGORIES) {
    categoryTotalsMap.set(cat.id, {
      category: cat.id,
      type: cat.type,
      color: cat.color,
      clusterPos: cat.clusterPos,
      total: 0,
      count: 0,
    });
  }
  for (const tx of posted) {
    const entry = categoryTotalsMap.get(tx.category) || {
      category: tx.category,
      type: tx.type,
      color: '#94a3b8',
      clusterPos: [0, 0, 0],
      total: 0,
      count: 0,
    };
    entry.total += tx.amount;
    entry.count += 1;
    categoryTotalsMap.set(tx.category, entry);
  }
  const categoryBreakdown = Array.from(categoryTotalsMap.values()).filter((c) => c.count > 0 || c.type === 'expense');

  const spendingTrend = [];
  for (let i = 13; i >= 0; i--) {
    const date = addDays(todayStr, -i);
    const dayExpense = posted
      .filter((t) => t.type === 'expense' && t.occurred_at === date)
      .reduce((s, t) => s + t.amount, 0);
    const dayIncome = posted
      .filter((t) => t.type === 'income' && t.occurred_at === date)
      .reduce((s, t) => s + t.amount, 0);
    spendingTrend.push({
      date,
      shortDate: date.slice(5),
      expense: dayExpense,
      income: dayIncome,
      dailyLimit: budget?.daily_limit ?? 950,
    });
  }

  const recurringPayments = recurringRaw.map((r) => ({
    ...r,
    days_until_due: diffDays(todayStr, r.next_due_date),
  }));

  const habits = {
    ...habitRow,
    cycle_progress: habitRow.current_streak % 3 === 0 && habitRow.current_streak > 0 ? 3 : habitRow.current_streak % 3,
    badge_catalog: BADGE_CATALOG,
  };

  return {
    today: todayStr,
    totals: {
      totalIncome,
      totalExpense,
      netBalance: totalIncome - totalExpense,
      dailySpend,
      weeklySpend,
      monthlySpend,
    },
    budget,
    weeklySummary,
    categoryBreakdown,
    spendingTrend,
    transactions,
    recurringPayments,
    savingsGoals,
    alerts,
    auditLog,
    auditChainStatus,
    habits,
    categories: CATEGORIES,
  };
}
