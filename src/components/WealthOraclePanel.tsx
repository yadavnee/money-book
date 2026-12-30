import React, { useState, useMemo } from 'react';
import { Sparkles, TrendingUp, Zap, ArrowUpRight, Coffee, Landmark, ShieldCheck } from 'lucide-react';
import { formatINR } from '../utils/currency';
import type { DashboardSnapshot, TransactionType } from '../types';

interface WealthOraclePanelProps {
  snapshot: DashboardSnapshot;
  onQuickLog: (payload: {
    type: TransactionType;
    amount: number;
    category: string;
    title: string;
    notes: string;
    occurred_at: string;
  }) => Promise<void>;
  onContributeGoal: (goalId: number, amount: number) => Promise<void>;
}

const QUICK_WINS = [
  {
    id: 'invest-2000',
    label: 'Invested ₹2,000',
    sub: 'SIP / Index Move',
    type: 'expense' as const,
    amount: 2000,
    category: 'Savings Transfer',
    title: 'Index / SIP Allocation',
    notes: 'Lombard quick-invest allocation',
    quip: (futureVal: number) =>
      `Recorded ₹2,000 Index / SIP allocation. Projected value at 12% p.a. reaches ${formatINR(futureVal)}.`,
  },
  {
    id: 'save-500',
    label: 'Saved ₹500',
    sub: 'Emergency Reserve',
    type: 'expense' as const,
    amount: 500,
    category: 'Savings Transfer',
    title: 'Emergency Reserve Transfer',
    notes: 'Lombard reserve allocation',
    quip: (futureVal: number) =>
      `Allocated ₹500 to Emergency Reserve. Projected compounded value: ${formatINR(futureVal)}.`,
  },
  {
    id: 'skip-350',
    label: 'Redirected ₹350',
    sub: 'Discretionary Save',
    type: 'expense' as const,
    amount: 350,
    category: 'Savings Transfer',
    title: 'Discretionary Spend Redirect',
    notes: 'Converted discretionary urge into reserve',
    quip: (futureVal: number) =>
      `Redirected ₹350 from discretionary spend into reserves—compounding to ${formatINR(futureVal)} over horizon.`,
  },
  {
    id: 'income-1500',
    label: 'Earned +₹1,500',
    sub: 'Side Yield / Bonus',
    type: 'income' as const,
    amount: 1500,
    category: 'Freelance & Yield',
    title: 'Side Yield / Cash Inflow',
    notes: 'Lombard yield entry',
    quip: () => `Logged +₹1,500 cash inflow. Operating liquidity and monthly savings rate updated.`,
  },
];

export const WealthOraclePanel: React.FC<WealthOraclePanelProps> = ({
  snapshot,
  onQuickLog,
  onContributeGoal,
}) => {
  const [horizonYears, setHorizonYears] = useState(10);
  const [customAmount, setCustomAmount] = useState('1000');
  const [customKind, setCustomKind] = useState<'save' | 'invest' | 'income'>('invest');
  const [oracleReply, setOracleReply] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const totalGoalReserves = useMemo(
    () => snapshot.savingsGoals.reduce((s, g) => s + g.current_amount, 0),
    [snapshot.savingsGoals]
  );

  const savingsRate = useMemo(() => {
    if (snapshot.totals.totalIncome <= 0) return 0;
    return Math.max(0, ((snapshot.totals.totalIncome - snapshot.totals.totalExpense) / snapshot.totals.totalIncome) * 100);
  }, [snapshot.totals]);

  const persona = useMemo(() => {
    if (savingsRate >= 45 || totalGoalReserves >= 3000) {
      return {
        title: 'High-Efficiency Allocation',
        badge: 'LIQUIDITY TIER I',
        verdict:
          'Net inflows consistently exceed operating expenses, keeping goal reserves expanding ahead of target benchmarks.',
      };
    }
    if (snapshot.habits.current_streak >= 3 && snapshot.totals.weeklySpend <= snapshot.budget.weekly_limit) {
      return {
        title: 'Balanced Pacing',
        badge: 'LIQUIDITY TIER II',
        verdict:
          'Verified multi-day logging cadence paired with controlled weekly spend inside budget thresholds.',
      };
    }
    return {
      title: 'Reserve Accumulation Phase',
      badge: 'ACTIVE ACCOUNT',
      verdict:
        'Log an investment transfer or goal contribution below to update your forward capital trajectory in real time.',
    };
  }, [savingsRate, totalGoalReserves, snapshot.habits.current_streak, snapshot.totals.weeklySpend, snapshot.budget.weekly_limit]);

  const compoundMultiplier = Math.pow(1.12, horizonYears);
  const projectedReserveValue = Math.round(Math.max(1000, totalGoalReserves) * compoundMultiplier);
  const coveredDailyRunway = Math.max(1, Math.floor(projectedReserveValue / Math.max(1, snapshot.budget.daily_limit || 1500)));
  const annualYieldAtHorizon = Math.round(projectedReserveValue * 0.12);

  const todayStr = new Date().toISOString().slice(0, 10);

  const handleQuickWin = async (item: (typeof QUICK_WINS)[number]) => {
    setBusyId(item.id);
    try {
      if (item.id === 'save-500' && snapshot.savingsGoals[0]) {
        await onContributeGoal(snapshot.savingsGoals[0].id, item.amount);
      } else {
        await onQuickLog({
          type: item.type,
          amount: item.amount,
          category: item.category,
          title: item.title,
          notes: item.notes,
          occurred_at: todayStr,
        });
      }
      const futureVal = Math.round(item.amount * compoundMultiplier);
      setOracleReply(item.quip(futureVal));
    } finally {
      setBusyId(null);
    }
  };

  const handleCustomPulse = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(customAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    setBusyId('custom');
    try {
      if (customKind === 'save' && snapshot.savingsGoals[0]) {
        await onContributeGoal(snapshot.savingsGoals[0].id, amt);
        const fv = Math.round(amt * compoundMultiplier);
        setOracleReply(
          `Saved ${formatINR(amt)} straight to ${snapshot.savingsGoals[0].name}! In ${horizonYears} yrs @ 12% p.a., that grows to ${formatINR(fv)}.`
        );
      } else if (customKind === 'invest') {
        await onQuickLog({
          type: 'expense',
          amount: amt,
          category: 'Savings Transfer',
          title: 'SIP / Portfolio Allocation',
          notes: 'Logged via Wealth Oracle',
          occurred_at: todayStr,
        });
        const fv = Math.round(amt * compoundMultiplier);
        setOracleReply(
          `Invested ${formatINR(amt)}! At 12% annual compounding, this single entry reaches ${formatINR(fv)} in ${horizonYears} years.`
        );
      } else {
        await onQuickLog({
          type: 'income',
          amount: amt,
          category: 'Freelance & Yield',
          title: 'Bonus / Yield Inflow',
          notes: 'Logged via Wealth Oracle',
          occurred_at: todayStr,
        });
        setOracleReply(`Treasury boosted by +${formatINR(amt)}! Your freedom runway just climbed.`);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="oracle-shell">
      {/* Left: Persona & Live Playful Oracle Response */}
      <div className="oracle-card">
        <div className="oracle-head">
          <span className="oracle-eyebrow">
            <Sparkles size={12} /> {persona.badge}
          </span>
          <span className="oracle-rate">Savings Rate {savingsRate.toFixed(0)}%</span>
        </div>

        <h3 className="oracle-persona-serif">{persona.title}</h3>
        <p className="oracle-verdict">{persona.verdict}</p>

        {oracleReply && (
          <div className="oracle-reply-box">
            <Zap size={14} className="oracle-reply-icon" />
            <span>{oracleReply}</span>
          </div>
        )}

        <div className="oracle-quick-label">QUICK CAPITAL ALLOCATION</div>
        <div className="oracle-quick-grid">
          {QUICK_WINS.map((w) => (
            <button
              key={w.id}
              type="button"
              disabled={busyId !== null}
              className="oracle-win-btn"
              onClick={() => handleQuickWin(w)}
            >
              <div>
                <strong>{busyId === w.id ? 'Recording...' : w.label}</strong>
                <span>{w.sub}</span>
              </div>
              <ArrowUpRight size={14} />
            </button>
          ))}
        </div>

        <form className="oracle-custom-form" onSubmit={handleCustomPulse}>
          <select value={customKind} onChange={(e) => setCustomKind(e.target.value as 'save' | 'invest' | 'income')}>
            <option value="invest">I Invested</option>
            <option value="save">I Saved</option>
            <option value="income">I Earned</option>
          </select>
          <input
            type="number"
            min="1"
            step="1"
            value={customAmount}
            onChange={(e) => setCustomAmount(e.target.value)}
            placeholder="₹ Amount"
            required
          />
          <button type="submit" className="btn-primary" disabled={busyId !== null}>
            {busyId === 'custom' ? 'Saving...' : 'Pulse In'}
          </button>
        </form>
      </div>

      {/* Right: Interactive Compounding Time-Machine */}
      <div className="oracle-card oracle-card-dark">
        <div className="oracle-head">
          <span className="oracle-eyebrow">
            <TrendingUp size={12} /> CAPITAL PROJECTION (@ 12% P.A.)
          </span>
          <span className="oracle-rate">{horizonYears}-Year Horizon</span>
        </div>

        <div className="oracle-projection-num">{formatINR(projectedReserveValue)}</div>
        <div className="oracle-projection-sub">
          Projected value of your {formatINR(totalGoalReserves)} goal reserves over {horizonYears} years
        </div>

        <div className="oracle-slider-box">
          <input
            type="range"
            min={1}
            max={15}
            step={1}
            value={horizonYears}
            onChange={(e) => setHorizonYears(Number(e.target.value))}
          />
          <div className="threshold-scale">
            <span>1 Year</span>
            <span>5 Years</span>
            <span>10 Years</span>
            <span>15 Years</span>
          </div>
        </div>

        <div className="oracle-equivalents">
          <div className="equiv-item">
            <Landmark size={15} />
            <div>
              <strong>{coveredDailyRunway} Days Operating Runway</strong>
              <span>Projected daily budget coverage from reserves alone</span>
            </div>
          </div>
          <div className="equiv-item">
            <Coffee size={15} />
            <div>
              <strong>{formatINR(annualYieldAtHorizon)} / yr Passive Yield</strong>
              <span>Estimated annual return at horizon without principal draw</span>
            </div>
          </div>
          <div className="equiv-item">
            <ShieldCheck size={15} />
            <div>
              <strong>{snapshot.habits.three_day_counter}× Verified 3-Day Cycles</strong>
              <span>Consistent ledger discipline across reporting windows</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
