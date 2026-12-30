import React, { useMemo, useState } from 'react';
import { TrendingDown, TrendingUp, PieChart, BarChart3, CalendarRange } from 'lucide-react';
import { formatINR } from '../utils/currency';
import type { CategoryBreakdownItem, SpendingTrendPoint, WeeklySummary, BudgetSettings } from '../types';

interface ChartsPanelProps {
  categoryBreakdown: CategoryBreakdownItem[];
  spendingTrend: SpendingTrendPoint[];
  weeklySummary: WeeklySummary;
  budget: BudgetSettings;
  selectedCategory: string | null;
  onSelectCategory: (cat: string | null) => void;
  mode?: 'weekly-trend' | 'categories' | 'all';
}

function buildSmoothCurvePath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX.toFixed(1)} ${p0.y.toFixed(1)}, ${midX.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export const ChartsPanel: React.FC<ChartsPanelProps> = ({
  categoryBreakdown,
  spendingTrend,
  weeklySummary,
  budget,
  selectedCategory,
  onSelectCategory,
  mode = 'all',
}) => {
  const [trendWindow, setTrendWindow] = useState<7 | 14>(14);
  const [activeTrendIdx, setActiveTrendIdx] = useState<number | null>(null);
  const [activeWeekIdx, setActiveWeekIdx] = useState<number | null>(null);
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);

  const visibleTrend = useMemo(
    () => (trendWindow === 7 ? spendingTrend.slice(-7) : spendingTrend),
    [spendingTrend, trendWindow]
  );

  const expenseCategories = categoryBreakdown
    .filter((c) => c.type === 'expense' && c.total > 0)
    .sort((a, b) => b.total - a.total);
  const totalExpense = expenseCategories.reduce((s, c) => s + c.total, 0) || 1;

  // Precision Multi-Ring Radial Instrument
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulativePct = 0;
  const donutSegments = expenseCategories.map((cat) => {
    const pct = cat.total / totalExpense;
    const dashArray = `${Math.max(0, pct * circumference - 2.2)} ${circumference}`;
    const dashOffset = -cumulativePct * circumference;
    cumulativePct += pct;
    return { ...cat, pct, dashArray, dashOffset };
  });

  const focusedCatId = hoveredCategory || selectedCategory;
  const focusedCat = focusedCatId ? donutSegments.find((s) => s.category === focusedCatId) : null;

  // Interactive Spend Curve SVG geometry
  const svgW = 520;
  const svgH = 205;
  const padLeft = 44;
  const padRight = 16;
  const padTop = 24;
  const padBottom = 26;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;

  const maxTrendVal =
    Math.max(budget?.daily_limit || 95, ...visibleTrend.map((d) => d.expense), 40) * 1.18;

  const xAt = (idx: number) => padLeft + (idx / Math.max(1, visibleTrend.length - 1)) * plotW;
  const yAt = (val: number) => padTop + plotH - Math.min(1, Math.max(0, val / maxTrendVal)) * plotH;

  const trendCoords = visibleTrend.map((pt, i) => ({ x: xAt(i), y: yAt(pt.expense) }));
  const expenseLinePath = buildSmoothCurvePath(trendCoords);
  const expenseAreaPath =
    trendCoords.length > 0
      ? `${expenseLinePath} L ${trendCoords[trendCoords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${trendCoords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const avgExpense =
    visibleTrend.length > 0 ? visibleTrend.reduce((s, p) => s + p.expense, 0) / visibleTrend.length : 0;
  const avgY = yAt(avgExpense);
  const limitY = yAt(budget?.daily_limit || 95);

  const clampedActiveIdx =
    activeTrendIdx !== null && activeTrendIdx < visibleTrend.length
      ? activeTrendIdx
      : visibleTrend.length > 0
        ? visibleTrend.length - 1
        : null;
  const activeDay = clampedActiveIdx !== null ? visibleTrend[clampedActiveIdx] : null;
  const activeWeekDay = activeWeekIdx !== null ? weeklySummary.days[activeWeekIdx] : null;
  const maxWeekDay = Math.max(1, ...weeklySummary.days.map((d) => Math.max(d.expense, d.income)));
  const colWidth = plotW / Math.max(1, visibleTrend.length);

  const weeklyCapPct =
    budget.weekly_limit > 0 ? Math.min(100, (weeklySummary.expenseTotal / budget.weekly_limit) * 100) : 0;

  return (
    <div className="panel-stack">
      {/* Architectural Weekly Cashflow Matrix */}
      {(mode === 'all' || mode === 'weekly-trend') && (
        <section className="glass-card">
          <div className="card-header">
            <div className="card-title-row">
              <CalendarRange size={15} className="accent-icon" />
              <h3>Weekly Cashflow Telemetry</h3>
            </div>
            <span className="pill-subtle">
              {activeWeekDay
                ? `${activeWeekDay.label} (${activeWeekDay.date.slice(5)}): +${formatINR(activeWeekDay.income)} / -${formatINR(activeWeekDay.expense)}`
                : `${weeklySummary.periodStart.slice(5)} – ${weeklySummary.periodEnd.slice(5)}`}
            </span>
          </div>

          <div className="weekly-kpis-pro">
            <div className="kpi-pro-cell">
              <span>7-Day Outflow</span>
              <strong>{formatINR(weeklySummary.expenseTotal, 2)}</strong>
              <small className={weeklySummary.expenseDeltaPct <= 0 ? 'text-income' : 'text-warn'}>
                {weeklySummary.expenseDeltaPct <= 0 ? <TrendingDown size={11} /> : <TrendingUp size={11} />}
                {Math.abs(weeklySummary.expenseDeltaPct).toFixed(1)}% vs prior
              </small>
            </div>
            <div className="kpi-pro-cell">
              <span>7-Day Inflow</span>
              <strong className="text-income">{formatINR(weeklySummary.incomeTotal, 2)}</strong>
              <small className="text-muted">{weeklySummary.transactionCount} cleared entries</small>
            </div>
            <div className="kpi-pro-cell">
              <span>Net Position</span>
              <strong className={weeklySummary.netCashflow >= 0 ? 'text-income' : 'text-expense'}>
                {weeklySummary.netCashflow >= 0 ? '+' : '-'}
                {formatINR(Math.abs(weeklySummary.netCashflow), 2)}
              </strong>
              <small className="text-muted">{weeklyCapPct.toFixed(0)}% of {formatINR(budget.weekly_limit)} cap</small>
            </div>
          </div>

          {/* 7-Day Dual Pillar Equalizer Chart */}
          <div className="eq-chart-shell" onMouseLeave={() => setActiveWeekIdx(null)}>
            <div className="eq-legend-row">
              <span>
                <i className="eq-dot eq-dot-in" /> Inflow
              </span>
              <span>
                <i className="eq-dot eq-dot-out" /> Outflow
              </span>
              <span className="eq-cap-note">Daily avg: {formatINR(weeklySummary.expenseTotal / 7)}</span>
            </div>

            <div className="eq-columns">
              {weeklySummary.days.map((day, idx) => {
                const expPct = Math.max(4, Math.round((day.expense / maxWeekDay) * 100));
                const incPct = day.income > 0 ? Math.max(6, Math.round((day.income / maxWeekDay) * 100)) : 0;
                const netDay = day.income - day.expense;
                const isActive = activeWeekIdx === idx;
                return (
                  <button
                    key={day.date}
                    type="button"
                    className={`eq-day-col ${isActive ? 'eq-day-active' : ''}`}
                    onMouseEnter={() => setActiveWeekIdx(idx)}
                    onClick={() => setActiveWeekIdx(isActive ? null : idx)}
                  >
                    <div className="eq-bars-pair">
                      <div className="eq-pillar-track">
                        {incPct > 0 && <div className="eq-pillar-in" style={{ height: `${incPct}%` }} />}
                      </div>
                      <div className="eq-pillar-track">
                        <div className="eq-pillar-out" style={{ height: `${expPct}%` }} />
                      </div>
                    </div>
                    <span className="eq-day-name">{day.label}</span>
                    <small className={`eq-day-net ${netDay >= 0 ? 'text-income' : 'text-muted'}`}>
                      {day.expense > 0 || day.income > 0 ? formatINR(day.expense || day.income) : '—'}
                    </small>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Precision Radial Gauge & Ranked Category Allocation */}
      {(mode === 'all' || mode === 'categories') && (
        <section className="glass-card">
          <div className="card-header">
            <div className="card-title-row">
              <PieChart size={15} className="accent-icon" />
              <h3>Allocation Architecture</h3>
            </div>
            <span className="pill-subtle">
              {focusedCat ? `${focusedCat.category} · ${(focusedCat.pct * 100).toFixed(1)}%` : `${expenseCategories.length} active buckets`}
            </span>
          </div>

          <div className="category-chart-grid">
            <div className="donut-wrap">
              <svg viewBox="0 0 150 150" className="donut-svg">
                {/* Architectural outer reticle ring */}
                <circle cx="75" cy="75" r={67} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1" strokeDasharray="2 6" />
                <circle cx="75" cy="75" r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="11" />
                {donutSegments.map((seg) => {
                  const isSel = selectedCategory === seg.category || hoveredCategory === seg.category;
                  return (
                    <circle
                      key={seg.category}
                      cx="75"
                      cy="75"
                      r={radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={isSel ? 15 : 11}
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                      transform="rotate(-90 75 75)"
                      className="donut-segment"
                      onMouseEnter={() => setHoveredCategory(seg.category)}
                      onMouseLeave={() => setHoveredCategory(null)}
                      onClick={() => onSelectCategory(selectedCategory === seg.category ? null : seg.category)}
                    />
                  );
                })}
              </svg>
              <div className="donut-center">
                <span>{focusedCat ? `${(focusedCat.pct * 100).toFixed(0)}% SHARE` : 'TOTAL OUT'}</span>
                <strong>{formatINR(focusedCat ? focusedCat.total : totalExpense)}</strong>
              </div>
            </div>

            <div className="category-bars-list">
              {expenseCategories.map((cat, idx) => {
                const pct = (cat.total / totalExpense) * 100;
                const catLimit = budget.category_limits?.[cat.category];
                const capRatio = catLimit ? cat.total / catLimit : pct / 100;
                const isSavingMove = cat.category === 'Savings Transfer';
                const spendState = isSavingMove
                  ? 'reserve'
                  : capRatio >= 0.85 || pct >= 35
                    ? 'high'
                    : capRatio >= 0.55 || pct >= 18
                      ? 'warn'
                      : 'calm';
                const stateLabel = isSavingMove
                  ? 'SAVINGS'
                  : spendState === 'high'
                    ? 'HIGH SPEND'
                    : spendState === 'warn'
                      ? 'ELEVATED'
                      : 'CONTROLLED';
                const isSel = selectedCategory === cat.category;
                return (
                  <button
                    key={cat.category}
                    type="button"
                    className={`cat-bar-item cat-state-${spendState} ${isSel ? 'cat-bar-item-active' : ''}`}
                    onMouseEnter={() => setHoveredCategory(cat.category)}
                    onMouseLeave={() => setHoveredCategory(null)}
                    onClick={() => onSelectCategory(isSel ? null : cat.category)}
                  >
                    <div className="cat-bar-top">
                      <span className="cat-bar-name">
                        <span className="cat-rank">0{idx + 1}</span>
                        <span className="cluster-dot" style={{ backgroundColor: cat.color }} />
                        <span className="cat-label-muted">{cat.category}</span>
                        <span className={`cat-status-pill status-${spendState}`}>{stateLabel}</span>
                      </span>
                      <span className="cat-bar-val">
                        <strong className="cat-bar-amount-bold">{formatINR(cat.total)}</strong>{' '}
                        <small className="cat-share-muted">{pct.toFixed(0)}%</small>
                      </span>
                    </div>
                    <div className="cat-bar-track">
                      <div className="cat-bar-fill" style={{ width: `${Math.min(100, pct)}%`, backgroundColor: cat.color }} />
                    </div>
                    <div className="cat-bar-limit">
                      <span>{cat.count} txns</span>
                      {catLimit ? (
                        <span>
                          {formatINR(cat.total)} / {formatINR(catLimit)} ({((cat.total / catLimit) * 100).toFixed(0)}%)
                        </span>
                      ) : (
                        <span>{pct.toFixed(1)}% weight</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Interactive Spend Velocity Curve with 7D / 14D Toggle & Threshold Shading */}
      {(mode === 'all' || mode === 'weekly-trend') && (
        <section className="glass-card">
          <div className="card-header">
            <div className="card-title-row">
              <BarChart3 size={15} className="accent-icon" />
              <h3>Spend Curve vs Daily Cap</h3>
            </div>
            <div className="btn-row">
              <div className="segmented-toggle" role="group" aria-label="Window">
                <button
                  type="button"
                  className={trendWindow === 7 ? 'seg-active' : ''}
                  onClick={() => setTrendWindow(7)}
                >
                  7D
                </button>
                <button
                  type="button"
                  className={trendWindow === 14 ? 'seg-active' : ''}
                  onClick={() => setTrendWindow(14)}
                >
                  14D
                </button>
              </div>
              {activeDay && (
                <span className="pill-subtle pill-active-readout">
                  {activeDay.date.slice(5)}: <strong>-{formatINR(activeDay.expense, 2)}</strong>
                  {activeDay.income > 0 ? ` / +${formatINR(activeDay.income)}` : ''}
                </span>
              )}
            </div>
          </div>

          <div className="trend-chart-wrap">
            <svg viewBox={`0 0 ${svgW} ${svgH}`} className="trend-svg">
              <defs>
                <linearGradient id="spendGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
                </linearGradient>
                <linearGradient id="breachZone" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f87171" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="#f87171" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Shaded Over-Threshold Band */}
              {limitY > padTop && (
                <rect x={padLeft} y={padTop} width={plotW} height={Math.max(0, limitY - padTop)} fill="url(#breachZone)" />
              )}

              {/* Subtle Y-axis gridlines */}
              {[0, 0.5, 1].map((frac) => {
                const y = padTop + plotH * (1 - frac);
                const val = Math.round(maxTrendVal * frac);
                return (
                  <g key={frac}>
                    <line x1={padLeft} y1={y} x2={svgW - padRight} y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
                    <text x={padLeft - 6} y={y + 3} textAnchor="end" fill="#7c8596" fontSize="9.5" fontFamily="JetBrains Mono">
                      ₹{val}
                    </text>
                  </g>
                );
              })}

              {/* Moving Average Reference Line */}
              <line
                x1={padLeft}
                y1={avgY}
                x2={svgW - padRight}
                y2={avgY}
                stroke="rgba(148,163,184,0.4)"
                strokeWidth="1"
                strokeDasharray="2 3"
              />
              <text x={padLeft + 4} y={avgY - 5} textAnchor="start" fill="#8c95a6" fontSize="9" fontFamily="JetBrains Mono">
                Avg {formatINR(avgExpense)}
              </text>

              {/* Daily Cap Reference Line */}
              <line
                x1={padLeft}
                y1={limitY}
                x2={svgW - padRight}
                y2={limitY}
                stroke="#fbbf24"
                strokeWidth="1.2"
                strokeDasharray="4 4"
                opacity="0.85"
              />
              <text x={svgW - padRight} y={limitY - 5} textAnchor="end" fill="#fbbf24" fontSize="9.5" fontFamily="JetBrains Mono">
                Cap {formatINR(budget.daily_limit)}
              </text>

              {/* Smooth Curve & Fill */}
              <path d={expenseAreaPath} fill="url(#spendGrad)" />
              <path d={expenseLinePath} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />

              {/* Vertical Crosshair & Floating Value Pill */}
              {clampedActiveIdx !== null && trendCoords[clampedActiveIdx] && (
                <>
                  <line
                    x1={trendCoords[clampedActiveIdx].x}
                    y1={padTop}
                    x2={trendCoords[clampedActiveIdx].x}
                    y2={padTop + plotH}
                    stroke="rgba(255,255,255,0.26)"
                    strokeWidth="1"
                  />
                  <text
                    x={Math.min(svgW - 50, Math.max(padLeft + 26, trendCoords[clampedActiveIdx].x))}
                    y={13}
                    textAnchor="middle"
                    fill="#f4f5f7"
                    fontSize="10"
                    fontFamily="JetBrains Mono"
                  >
                    {visibleTrend[clampedActiveIdx].shortDate} · {formatINR(visibleTrend[clampedActiveIdx].expense)}
                  </text>
                </>
              )}

              {/* Data Points */}
              {visibleTrend.map((pt, i) => {
                const cx = trendCoords[i].x;
                const cy = trendCoords[i].y;
                const overLimit = pt.expense > budget.daily_limit;
                const isSelected = clampedActiveIdx === i;
                return (
                  <g key={pt.date} pointerEvents="none">
                    {isSelected && (
                      <circle cx={cx} cy={cy} r={8} fill="none" stroke={overLimit ? '#f87171' : 'var(--accent)'} strokeWidth="1.5" opacity="0.7" />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSelected ? 4.5 : overLimit ? 3.5 : 2.5}
                      fill={overLimit ? '#f87171' : isSelected ? '#f4f5f7' : 'var(--accent)'}
                    />
                    {(trendWindow === 7 || i % 2 === 0) && (
                      <text
                        x={cx}
                        y={svgH - 6}
                        textAnchor="middle"
                        fill={isSelected ? '#f4f5f7' : '#7c8596'}
                        fontSize="9.5"
                        fontFamily="JetBrains Mono"
                      >
                        {pt.shortDate}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Full-height interactive hit targets */}
              {visibleTrend.map((pt, i) => {
                const hitX = xAt(i) - colWidth / 2;
                return (
                  <rect
                    key={`hit-${pt.date}`}
                    x={Math.max(padLeft - 6, hitX)}
                    y={padTop}
                    width={colWidth}
                    height={plotH + padBottom}
                    fill="transparent"
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setActiveTrendIdx(i)}
                    onPointerDown={() => setActiveTrendIdx(i)}
                    onClick={() => setActiveTrendIdx(i)}
                  />
                );
              })}
            </svg>
          </div>
        </section>
      )}
    </div>
  );
};
