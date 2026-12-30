import React, { useState } from 'react';
import { Flame, Award, Palette, Target, Plus, Sparkles, CheckCircle2, Lock } from 'lucide-react';
import { formatINR } from '../utils/currency';
import { THEMES, type HabitState, type SavingsGoal } from '../types';

interface HabitAndGoalsPanelProps {
  habits: HabitState;
  savingsGoals: SavingsGoal[];
  onContributeGoal: (goalId: number, amount: number) => Promise<void>;
  onCreateGoal: (payload: { name: string; target_amount: number; current_amount: number; color: string }) => Promise<void>;
  onUpdatePreferences: (prefs: { selected_avatar?: string; selected_theme?: string }) => Promise<void>;
}

const EvolvingCompanionSVG: React.FC<{ avatarId: string; stage: number }> = ({ avatarId, stage }) => {
  if (avatarId === 'nebula-orb') {
    return (
      <svg viewBox="0 0 80 80" className="companion-svg">
        <defs>
          <radialGradient id="orbGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#e0f2fe" />
            <stop offset="55%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="transparent" />
          </radialGradient>
        </defs>
        <circle cx="40" cy="40" r={18 + stage * 4} fill="url(#orbGrad)" opacity="0.85" />
        <circle cx="40" cy="40" r={10 + stage * 2} fill="var(--accent-2)" opacity="0.9" />
        {stage >= 2 && (
          <ellipse cx="40" cy="40" rx="30" ry="11" fill="none" stroke="#e2e8f0" strokeWidth="1.4" opacity="0.7" transform="rotate(-22 40 40)" />
        )}
        {stage >= 3 && (
          <ellipse cx="40" cy="40" rx="32" ry="11" fill="none" stroke="var(--accent)" strokeWidth="1.4" opacity="0.8" transform="rotate(28 40 40)" />
        )}
      </svg>
    );
  }

  // Default: Astral Botanical Sprout -> Luminous Bonsai
  return (
    <svg viewBox="0 0 80 80" className="companion-svg">
      <circle cx="40" cy="40" r="32" fill="rgba(56,189,248,0.08)" stroke="rgba(56,189,248,0.25)" strokeWidth="1" />
      <path d="M24 62 Q40 56 56 62" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M40 59 L40 34" stroke="#34d399" strokeWidth="3" strokeLinecap="round" />
      <path d="M40 46 Q28 40 26 30 Q36 32 40 42" fill="#34d399" opacity="0.9" />
      {stage >= 2 && <path d="M40 41 Q53 35 55 24 Q44 26 40 37" fill="var(--accent)" opacity="0.9" />}
      {stage >= 3 && (
        <>
          <circle cx="40" cy="24" r="5.5" fill="#fde047" opacity="0.95" />
          <circle cx="25" cy="25" r="2.2" fill="#e0f2fe" />
          <circle cx="55" cy="20" r="2.5" fill="#e0f2fe" />
        </>
      )}
    </svg>
  );
};

export const HabitAndGoalsPanel: React.FC<HabitAndGoalsPanelProps> = ({
  habits,
  savingsGoals,
  onContributeGoal,
  onCreateGoal,
  onUpdatePreferences,
}) => {
  const [contribAmounts, setContribAmounts] = useState<Record<number, string>>({});
  const [showNewGoal, setShowNewGoal] = useState(false);
  const [newGoalName, setNewGoalName] = useState('');
  const [newGoalTarget, setNewGoalTarget] = useState('1000');
  const [newGoalColor, setNewGoalColor] = useState('#38bdf8');
  const [busyGoalId, setBusyGoalId] = useState<number | null>(null);

  const evolutionStage = habits.xp >= 300 ? 3 : habits.xp >= 120 ? 2 : 1;
  const stageNames = ['', 'Seedling Spark', 'Luminous Bloom', 'Astral Constellation'];

  const handleContrib = async (goalId: number, amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    setBusyGoalId(goalId);
    try {
      await onContributeGoal(goalId, amount);
    } finally {
      setBusyGoalId(null);
    }
  };

  const handleCreateGoalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number(newGoalTarget);
    if (!newGoalName.trim() || !Number.isFinite(target) || target <= 0) return;
    await onCreateGoal({ name: newGoalName.trim(), target_amount: target, current_amount: 0, color: newGoalColor });
    setNewGoalName('');
    setNewGoalTarget('1000');
    setShowNewGoal(false);
  };

  return (
    <div className="panel-stack">
      {/* Supportive Habit Momentum & Evolving Companion */}
      <section className="glass-card">
        <div className="card-header">
          <div className="card-title-row">
            <Flame size={16} className="accent-icon" />
            <h3>Calm Habit Momentum</h3>
          </div>
          <span className="pill-subtle">{habits.xp} XP • Stage {evolutionStage}/3</span>
        </div>

        <div className="companion-row">
          <div className="companion-avatar-box">
            <EvolvingCompanionSVG avatarId={habits.selected_avatar} stage={evolutionStage} />
            <div className="avatar-toggle">
              <button
                type="button"
                className={habits.selected_avatar === 'astral-seed' ? 'active' : ''}
                onClick={() => onUpdatePreferences({ selected_avatar: 'astral-seed' })}
              >
                Sprout
              </button>
              <button
                type="button"
                className={habits.selected_avatar === 'nebula-orb' ? 'active' : ''}
                onClick={() => onUpdatePreferences({ selected_avatar: 'nebula-orb' })}
              >
                Nebula
              </button>
            </div>
          </div>

          <div className="streak-stats-col">
            <div className="streak-title">{stageNames[evolutionStage]}</div>
            <p className="streak-subtext">
              Gentle daily check-ins build steady awareness—no harsh penalties if life gets busy.
            </p>

            <div className="streak-metrics-grid">
              <div className="streak-box">
                <span>Current Streak</span>
                <strong>{habits.current_streak} days</strong>
              </div>
              <div className="streak-box streak-box-highlight">
                <span>3-Day Counter</span>
                <strong>{habits.three_day_counter}×</strong>
              </div>
              <div className="streak-box">
                <span>Longest Run</span>
                <strong>{habits.longest_streak} days</strong>
              </div>
            </div>

            {/* 3-day state counter progress */}
            <div className="three-day-meter">
              <div className="three-day-header">
                <span>Next 3-Day Consistency Increment</span>
                <span>{habits.cycle_progress} / 3 days</span>
              </div>
              <div className="three-day-dots">
                {[1, 2, 3].map((step) => (
                  <div key={step} className={`three-day-pip ${habits.cycle_progress >= step ? 'pip-lit' : ''}`}>
                    Day {step}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Evolving Themes */}
        <div className="subsection-block">
          <div className="subsection-title">
            <Palette size={14} />
            <span>Atmospheric Themes (Evolve with XP)</span>
          </div>
          <div className="theme-grid">
            {THEMES.map((t) => {
              const unlocked = habits.xp >= t.minXp;
              const active = habits.selected_theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={!unlocked}
                  onClick={() => onUpdatePreferences({ selected_theme: t.id })}
                  className={`theme-chip ${active ? 'theme-chip-active' : ''} ${!unlocked ? 'theme-chip-locked' : ''}`}
                >
                  <span className="theme-swatch" style={{ background: `linear-gradient(135deg, ${t.accent}, ${t.accentSecondary})` }} />
                  <div className="theme-chip-info">
                    <strong>{t.name}</strong>
                    <small>{unlocked ? (active ? 'Active' : 'Unlocked') : `Unlocks at ${t.minXp} XP`}</small>
                  </div>
                  {!unlocked && <Lock size={12} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Visual Rewards & Badges */}
        <div className="subsection-block">
          <div className="subsection-title">
            <Award size={14} />
            <span>Milestone Badges ({habits.unlocked_badges.length}/{habits.badge_catalog.length})</span>
          </div>
          <div className="badges-grid">
            {habits.badge_catalog.map((b) => {
              const earned = habits.unlocked_badges.includes(b.id);
              return (
                <div key={b.id} className={`badge-card ${earned ? 'badge-earned' : 'badge-locked'}`} title={b.description}>
                  <div className="badge-icon">
                    {earned ? <CheckCircle2 size={14} /> : <Sparkles size={14} />}
                  </div>
                  <div>
                    <div className="badge-name">{b.name}</div>
                    <div className="badge-desc">{b.description}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Savings Goals with Transforming Animated Progress Bars */}
      <section className="glass-card">
        <div className="card-header">
          <div className="card-title-row">
            <Target size={16} className="accent-icon" />
            <h3>Savings Goals</h3>
          </div>
          <button type="button" className="btn-mini" onClick={() => setShowNewGoal((v) => !v)}>
            <Plus size={13} />
            <span>New Goal</span>
          </button>
        </div>

        {showNewGoal && (
          <form className="inline-form" onSubmit={handleCreateGoalSubmit}>
            <input
              type="text"
              placeholder="Fund name (e.g. Solar Upgrade)"
              value={newGoalName}
              onChange={(e) => setNewGoalName(e.target.value)}
              required
            />
            <input
              type="number"
              min="1"
              step="1"
              placeholder="Target ₹"
              value={newGoalTarget}
              onChange={(e) => setNewGoalTarget(e.target.value)}
              required
            />
            <input type="color" value={newGoalColor} onChange={(e) => setNewGoalColor(e.target.value)} title="Goal aura color" />
            <button type="submit" className="btn-primary-sm">Create</button>
          </form>
        )}

        <div className="goals-list">
          {savingsGoals.map((goal) => {
            const pct = Math.min(100, (goal.current_amount / goal.target_amount) * 100);
            const tierClass = pct >= 100 ? 'tier-complete' : pct >= 75 ? 'tier-high' : pct >= 40 ? 'tier-mid' : 'tier-start';
            return (
              <div key={goal.id} className="goal-item">
                <div className="goal-top">
                  <div>
                    <strong className="goal-name">{goal.name}</strong>
                    {goal.target_date && <span className="goal-date">Target {goal.target_date}</span>}
                    <span className="goal-milestone-tag">
                      {pct >= 100
                        ? '100% Funded'
                        : pct >= 75
                          ? '75% Near Target'
                          : pct >= 50
                            ? '50% Halfway'
                            : 'Active Reserve'}
                    </span>
                  </div>
                  <div className="goal-figures">
                    <strong>{formatINR(goal.current_amount)}</strong>
                    <span> / {formatINR(goal.target_amount)} ({pct.toFixed(0)}%)</span>
                  </div>
                </div>

                {/* Transforming Progress Bar with Shimmer & Milestone Notches */}
                <div className={`transforming-progress-track ${tierClass}`}>
                  <div
                    className="transforming-progress-fill"
                    style={{
                      width: `${pct}%`,
                      background: `linear-gradient(90deg, ${goal.color}aa, ${goal.color}, #e0f2fe)`,
                      boxShadow: `0 0 16px ${goal.color}77`,
                    }}
                  />
                  <span className="milestone-tick" style={{ left: '25%' }} />
                  <span className="milestone-tick" style={{ left: '50%' }} />
                  <span className="milestone-tick" style={{ left: '75%' }} />
                </div>

                <div className="goal-actions">
                  <button
                    type="button"
                    className="btn-mini"
                    disabled={busyGoalId === goal.id}
                    onClick={() => handleContrib(goal.id, 500)}
                  >
                    +₹500
                  </button>
                  <button
                    type="button"
                    className="btn-mini"
                    disabled={busyGoalId === goal.id}
                    onClick={() => handleContrib(goal.id, 1500)}
                  >
                    +₹1,500
                  </button>
                  <div className="custom-contrib">
                    <input
                      type="number"
                      min="1"
                      placeholder="Custom ₹"
                      value={contribAmounts[goal.id] || ''}
                      onChange={(e) => setContribAmounts((prev) => ({ ...prev, [goal.id]: e.target.value }))}
                    />
                    <button
                      type="button"
                      className="btn-primary-sm"
                      disabled={busyGoalId === goal.id}
                      onClick={() => {
                        const val = Number(contribAmounts[goal.id]);
                        if (val > 0) {
                          handleContrib(goal.id, val);
                          setContribAmounts((prev) => ({ ...prev, [goal.id]: '' }));
                        }
                      }}
                    >
                      Fund
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
