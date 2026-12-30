import React, { useState } from 'react';
import {
  BellRing,
  ShieldCheck,
  CalendarClock,
  ReceiptText,
  History,
  Check,
  Sliders,
  Plus,
  Pencil,
  Ban,
  RefreshCw,
  Download,
} from 'lucide-react';
import { formatINR, formatSignedINR } from '../utils/currency';
import type {
  AlertItem,
  AuditLogEntry,
  BudgetSettings,
  CategoryMeta,
  RecurringPayment,
  Transaction,
} from '../types';

interface LedgerAndAlertsPanelProps {
  totals: {
    dailySpend: number;
    weeklySpend: number;
    monthlySpend: number;
  };
  budget: BudgetSettings;
  alerts: AlertItem[];
  recurringPayments: RecurringPayment[];
  transactions: Transaction[];
  auditLog: AuditLogEntry[];
  auditChainStatus: { valid: boolean; count: number; brokenAtId?: number };
  categories: CategoryMeta[];
  selectedCategory: string | null;
  onRunDailyCheck: () => Promise<void>;
  onUpdateBudget: (payload: Partial<BudgetSettings>) => Promise<void>;
  onAckAlert: (id: number) => Promise<void>;
  onAckAllAlerts: () => Promise<void>;
  onPayRecurring: (id: number) => Promise<void>;
  onCreateRecurring: (payload: {
    title: string;
    amount: number;
    category: string;
    cadence: 'weekly' | 'monthly' | 'yearly';
    next_due_date: string;
    alert_days_before: number;
  }) => Promise<void>;
  onEditTransaction: (tx: Transaction) => void;
  onVoidTransaction: (tx: Transaction) => Promise<void>;
  mode?: 'alerts-bills' | 'ledger' | 'all';
}

export const LedgerAndAlertsPanel: React.FC<LedgerAndAlertsPanelProps> = ({
  totals,
  budget,
  alerts,
  recurringPayments,
  transactions,
  auditLog,
  auditChainStatus,
  categories,
  selectedCategory,
  onRunDailyCheck,
  onUpdateBudget,
  onAckAlert,
  onAckAllAlerts,
  onPayRecurring,
  onCreateRecurring,
  onEditTransaction,
  onVoidTransaction,
  mode = 'all',
}) => {
  const [ledgerTab, setLedgerTab] = useState<'transactions' | 'audit'>('transactions');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingBudget, setEditingBudget] = useState(false);
  const [dailyInput, setDailyInput] = useState(String(budget.daily_limit));
  const [weeklyInput, setWeeklyInput] = useState(String(budget.weekly_limit));
  const [monthlyInput, setMonthlyInput] = useState(String(budget.monthly_limit));
  const [showNewRec, setShowNewRec] = useState(false);
  const [recTitle, setRecTitle] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recCategory, setRecCategory] = useState('Utilities');
  const [recDueDate, setRecDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [checkingBudget, setCheckingBudget] = useState(false);

  const unackAlerts = alerts.filter((a) => !a.acknowledged);

  const paceBars = [
    { label: 'Daily Pace', spend: totals.dailySpend, limit: budget.daily_limit },
    { label: 'Weekly Pace', spend: totals.weeklySpend, limit: budget.weekly_limit },
    { label: 'Monthly Pace', spend: totals.monthlySpend, limit: budget.monthly_limit },
  ];

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateBudget({
      daily_limit: Number(dailyInput),
      weekly_limit: Number(weeklyInput),
      monthly_limit: Number(monthlyInput),
    });
    setEditingBudget(false);
  };

  const handleCreateRec = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(recAmount);
    if (!recTitle.trim() || !Number.isFinite(amt) || amt <= 0) return;
    await onCreateRecurring({
      title: recTitle.trim(),
      amount: amt,
      category: recCategory,
      cadence: 'monthly',
      next_due_date: recDueDate,
      alert_days_before: 4,
    });
    setRecTitle('');
    setRecAmount('');
    setShowNewRec(false);
  };

  const filteredTx = transactions.filter((tx) => {
    if (selectedCategory && tx.category !== selectedCategory) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return tx.title.toLowerCase().includes(q) || tx.category.toLowerCase().includes(q) || tx.notes.toLowerCase().includes(q);
    }
    return true;
  });

  const handleExportCsv = () => {
    const header = ['ID', 'Date', 'Type', 'Category', 'Title', 'Amount (INR)', 'Status', 'Notes'];
    const rows = filteredTx.map((t) => [
      t.id,
      t.occurred_at,
      t.type,
      `"${t.category.replace(/"/g, '""')}"`,
      `"${t.title.replace(/"/g, '""')}"`,
      t.amount.toFixed(2),
      t.status,
      `"${(t.notes || '').replace(/"/g, '""')}"`,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lombard-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="panel-stack">
      {/* Daily Budget Check & Pace Alarm Center */}
      {(mode === 'all' || mode === 'alerts-bills') && (
      <section className="glass-card">
        <div className="card-header">
          <div className="card-title-row">
            <BellRing size={16} className="accent-icon" />
            <h3>Daily Budget Check & Alarms</h3>
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn-mini"
              disabled={checkingBudget}
              onClick={async () => {
                setCheckingBudget(true);
                try {
                  await onRunDailyCheck();
                } finally {
                  setCheckingBudget(false);
                }
              }}
            >
              <RefreshCw size={12} className={checkingBudget ? 'spin' : ''} />
              <span>Run Daily Check</span>
            </button>
            <button
              type="button"
              className="btn-mini"
              onClick={() => {
                setDailyInput(String(budget.daily_limit));
                setWeeklyInput(String(budget.weekly_limit));
                setMonthlyInput(String(budget.monthly_limit));
                setEditingBudget((v) => !v);
              }}
            >
              <Sliders size={12} />
              <span>Targets</span>
            </button>
          </div>
        </div>

        {editingBudget && (
          <form className="budget-edit-form" onSubmit={handleSaveBudget}>
            <label>
              <span>Daily ₹</span>
              <input type="number" min="1" value={dailyInput} onChange={(e) => setDailyInput(e.target.value)} />
            </label>
            <label>
              <span>Weekly ₹</span>
              <input type="number" min="1" value={weeklyInput} onChange={(e) => setWeeklyInput(e.target.value)} />
            </label>
            <label>
              <span>Monthly ₹</span>
              <input type="number" min="1" value={monthlyInput} onChange={(e) => setMonthlyInput(e.target.value)} />
            </label>
            <button type="submit" className="btn-primary-sm">Save & Check</button>
          </form>
        )}

        <div className="pace-bars">
          {paceBars.map((bar) => {
            const pct = bar.limit > 0 ? (bar.spend / bar.limit) * 100 : 0;
            const remaining = bar.limit - bar.spend;
            const status =
              pct >= budget.alarm_threshold_pct ? 'alarm' : pct >= budget.warning_threshold_pct ? 'warning' : 'calm';
            const filledSegments = Math.min(20, Math.round((Math.min(100, pct) / 100) * 20));
            return (
              <div key={bar.label} className="pace-item pace-item-telemetry">
                <div className="pace-top">
                  <span className="pace-label-with-dot">
                    <i className={`pace-dot pace-dot-${status}`} />
                    {bar.label}
                  </span>
                  <span>
                    <strong>{formatINR(bar.spend, 2)}</strong> / {formatINR(bar.limit)}{' '}
                    <em className={`pace-pct pace-${status}`}>({pct.toFixed(0)}%)</em>
                  </span>
                </div>
                <div className="seg-pace-grid" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                  {Array.from({ length: 20 }).map((_, segIdx) => {
                    const active = segIdx < filledSegments;
                    const isWarnSegment = ((segIdx + 1) / 20) * 100 >= budget.warning_threshold_pct;
                    return (
                      <span
                        key={segIdx}
                        className={`seg-pace-cell ${active ? `seg-active-${status}` : isWarnSegment ? 'seg-warn-zone' : ''}`}
                      />
                    );
                  })}
                </div>
                <div className="pace-foot-meta">
                  <span>
                    {remaining >= 0
                      ? `${formatINR(remaining, 2)} headroom left`
                      : `Exceeded cap by ${formatINR(Math.abs(remaining), 2)}`}
                  </span>
                  <span>Warn @ {budget.warning_threshold_pct}%</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Notifications / Alarms Feed */}
        <div className="alerts-box">
          <div className="alerts-box-header">
            <span>Active Alerts ({unackAlerts.length})</span>
            {unackAlerts.length > 0 && (
              <button type="button" className="link-btn" onClick={onAckAllAlerts}>
                Clear all
              </button>
            )}
          </div>
          {alerts.length === 0 ? (
            <div className="empty-calm">All budgets are within your peaceful target pace.</div>
          ) : (
            <div className="alerts-list">
              {alerts.slice(0, 6).map((alert) => (
                <div key={alert.id} className={`alert-row alert-${alert.severity} ${alert.acknowledged ? 'alert-ack' : ''}`}>
                  <div className="alert-body">
                    <strong>{alert.title}</strong>
                    <p>{alert.message.replace(/\$([\d,.]+)/g, '₹$1')}</p>
                  </div>
                  {!alert.acknowledged && (
                    <button type="button" className="ack-btn" onClick={() => onAckAlert(alert.id)} title="Acknowledge">
                      <Check size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      )}

      {/* Recurring Payment Alerts */}
      {(mode === 'all' || mode === 'alerts-bills') && (
      <section className="glass-card">
        <div className="card-header">
          <div className="card-title-row">
            <CalendarClock size={16} className="accent-icon" />
            <h3>Recurring Payment Alerts</h3>
          </div>
          <button type="button" className="btn-mini" onClick={() => setShowNewRec((v) => !v)}>
            <Plus size={12} />
            <span>Add Bill</span>
          </button>
        </div>

        {showNewRec && (
          <form className="inline-form" onSubmit={handleCreateRec}>
            <input type="text" placeholder="Bill name" value={recTitle} onChange={(e) => setRecTitle(e.target.value)} required />
            <input type="number" min="0.01" step="0.01" placeholder="₹" value={recAmount} onChange={(e) => setRecAmount(e.target.value)} required />
            <select value={recCategory} onChange={(e) => setRecCategory(e.target.value)}>
              {categories
                .filter((c) => c.type === 'expense')
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.id}</option>
                ))}
            </select>
            <input type="date" value={recDueDate} onChange={(e) => setRecDueDate(e.target.value)} required />
            <button type="submit" className="btn-primary-sm">Save</button>
          </form>
        )}

        <div className="recurring-list">
          {recurringPayments.map((rec) => {
            const urgent = rec.days_until_due <= rec.alert_days_before;
            const dueLabel =
              rec.days_until_due < 0
                ? `${Math.abs(rec.days_until_due)}d overdue`
                : rec.days_until_due === 0
                  ? 'Due today'
                  : `In ${rec.days_until_due}d`;
            return (
              <div key={rec.id} className={`recurring-row ${urgent ? 'recurring-urgent' : ''}`}>
                <div>
                  <div className="rec-title">{rec.title}</div>
                  <div className="rec-meta">
                    <span>{rec.category}</span> • <span>{rec.cadence}</span> • <span>Due {rec.next_due_date}</span>
                  </div>
                </div>
                <div className="rec-right">
                  <span className={`due-pill ${urgent ? 'due-pill-warn' : ''}`}>{dueLabel}</span>
                  <strong className="rec-amt">{formatINR(rec.amount, 2)}</strong>
                  <button type="button" className="btn-mini" onClick={() => onPayRecurring(rec.id)}>
                    Pay & Log
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* Reliable Transaction History & Cryptographic Audit Log */}
      {(mode === 'all' || mode === 'ledger') && (
      <section className="glass-card">
        <div className="card-header">
          <div className="card-title-row">
            <ShieldCheck size={16} className="accent-icon" />
            <h3>Reliable Transaction Ledger</h3>
          </div>
          <div className="btn-row">
            <button type="button" className="btn-mini" onClick={handleExportCsv} title="Download ledger as CSV">
              <Download size={12} />
              <span>Export CSV</span>
            </button>
            <span className={`chain-badge ${auditChainStatus.valid ? 'chain-valid' : 'chain-broken'}`}>
              {auditChainStatus.valid ? `SHA-256 Verified • ${auditChainStatus.count} logs` : 'Chain Mismatch'}
            </span>
          </div>
        </div>

        <div className="tab-bar">
          <button
            type="button"
            className={ledgerTab === 'transactions' ? 'active' : ''}
            onClick={() => setLedgerTab('transactions')}
          >
            <ReceiptText size={14} />
            <span>Entries ({filteredTx.length})</span>
          </button>
          <button
            type="button"
            className={ledgerTab === 'audit' ? 'active' : ''}
            onClick={() => setLedgerTab('audit')}
          >
            <History size={14} />
            <span>Audit Trail ({auditLog.length})</span>
          </button>
        </div>

        {ledgerTab === 'transactions' ? (
          <>
            <input
              type="search"
              className="ledger-search"
              placeholder="Filter entries by title, category, or note..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <div className="ledger-list">
              {filteredTx.map((tx) => {
                const isReserveMove = tx.category === 'Savings Transfer';
                const rowTone =
                  tx.type === 'income' ? 'ledger-income-row' : isReserveMove ? 'ledger-reserve-row' : 'ledger-expense-row';
                const amtTone =
                  tx.type === 'income' ? 'text-income' : isReserveMove ? 'text-reserve' : 'text-expense';
                const kindBadge = tx.type === 'income' ? 'INFLOW' : isReserveMove ? 'SAVED' : 'SPEND';
                return (
                <div
                  key={tx.id}
                  className={`ledger-row ${rowTone} ${tx.status === 'voided' ? 'ledger-voided' : ''}`}
                >
                  <div className="ledger-main">
                    <div className="ledger-title">
                      <span>{tx.title}</span>
                      <span className={`tx-kind-pill kind-${kindBadge.toLowerCase()}`}>{kindBadge}</span>
                      {tx.status === 'voided' && <span className="void-tag">VOIDED</span>}
                    </div>
                    <div className="ledger-meta">
                      {tx.occurred_at} • {tx.category} {tx.notes ? `• ${tx.notes}` : ''}
                    </div>
                  </div>
                  <div className="ledger-right">
                    <strong className={`ledger-amount-bold ${amtTone}`}>
                      {formatSignedINR(tx.amount, tx.type)}
                    </strong>
                    {tx.status === 'posted' && (
                      <div className="ledger-actions">
                        <button type="button" title="Edit" onClick={() => onEditTransaction(tx)}>
                          <Pencil size={12} />
                        </button>
                        <button type="button" title="Void (preserves audit log)" onClick={() => onVoidTransaction(tx)}>
                          <Ban size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="audit-list">
            {auditLog.map((entry) => (
              <div key={entry.id} className="audit-row">
                <div className="audit-top">
                  <span className={`audit-action audit-${entry.action.toLowerCase()}`}>{entry.action}</span>
                  <span className="audit-hash">#{entry.id} • {entry.checksum}</span>
                </div>
                <div className="audit-summary">{entry.summary}</div>
                <div className="audit-time">{new Date(entry.created_at).toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}
    </div>
  );
};
