import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  Plus,
  QrCode,
  Palette,
  Volume2,
  VolumeX,
  Flame,
  Bell,
  Sparkles,
  ArrowDown,
  ArrowUpRight,
  User,
  LogOut,
  X,
  Search,
  Landmark,
  Wallet,
  Activity,
  Newspaper,
  Menu,
  Home,
  BarChart3,
} from 'lucide-react';
import { AtmosphericGrid3D, type SpatialMotionState } from './components/AtmosphericGrid3D';
import { ChartsPanel } from './components/ChartsPanel';
import { HabitAndGoalsPanel } from './components/HabitAndGoalsPanel';
import { LedgerAndAlertsPanel } from './components/LedgerAndAlertsPanel';
import { TransactionModal } from './components/TransactionModal';
import { ScannerModal } from './components/ScannerModal';
import { WealthOraclePanel } from './components/WealthOraclePanel';
import { AuthModal } from './components/AuthModal';
import { CommandPalette } from './components/CommandPalette';
import { SideNewsTicker } from './components/SideNewsTicker';
import { IndiaNewsPage } from './components/IndiaNewsPage';
import { guestContributeGoal, guestSaveTransaction, guestVoidTransaction } from './utils/guestSandbox';
import { playChime } from './utils/sound';
import { formatINR } from './utils/currency';
import {
  THEMES,
  type AuthUser,
  type DashboardSnapshot,
  type IndiaNewsItem,
  type IndiaNewsPayload,
  type Transaction,
  type TransactionType,
} from './types';

const CHAPTERS = [
  { id: 'hero', code: '01', label: 'Overview' },
  { id: 'rhythm', code: '02', label: 'Cashflow' },
  { id: 'categories', code: '03', label: 'Categories' },
  { id: 'oracle', code: '04', label: 'Forecast' },
  { id: 'safeguards', code: '05', label: 'Controls' },
  { id: 'ledger', code: '06', label: 'Ledger' },
];

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoomThreshold, setZoomThreshold] = useState(18);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [activeChapter, setActiveChapter] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [customAccent, setCustomAccent] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'treasury' | 'news'>('treasury');
  const [indiaNews, setIndiaNews] = useState<IndiaNewsPayload | null>(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [selectedNewsArticle, setSelectedNewsArticle] = useState<IndiaNewsItem | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('auth_token');
    if (urlToken) {
      localStorage.setItem('lombard_token', urlToken);
      window.history.replaceState({}, '', window.location.pathname);
      return urlToken;
    }
    return localStorage.getItem('lombard_token') || localStorage.getItem('gildhall_token');
  });
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [toast, setToast] = useState<{ title: string; message: string; severity: string } | null>(null);

  // High-frequency cursor & scroll state shared with WebGL loop (zero React re-renders)
  const motionRef = useRef<SpatialMotionState>({ pointerX: 0, pointerY: 0, scrollProgress: 0 });
  const cursorBeaconRef = useRef<HTMLDivElement | null>(null);
  const scrollProgressBarRef = useRef<HTMLDivElement | null>(null);
  const cursorPosRef = useRef({ x: -200, y: -200, tx: -200, ty: -200 });

  const authFetch = useCallback(
    (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
      }
      return fetch(input, { ...init, headers });
    },
    [authToken]
  );

  const loadDashboard = useCallback(async () => {
    try {
      const res = await authFetch('/api/dashboard');
      if (!res.ok) throw new Error(`Failed to fetch dashboard (${res.status})`);
      const data: DashboardSnapshot = await res.json();
      setSnapshot(data);
      setAuthUser(data.user || null);
      if (!data.authenticated && authToken) {
        localStorage.removeItem('lombard_token');
        localStorage.removeItem('gildhall_token');
        setAuthToken(null);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach MongoDB backend');
    } finally {
      setLoading(false);
    }
  }, [authFetch, authToken]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const loadIndiaNews = useCallback(async (forceRefresh = false) => {
    setNewsLoading(true);
    try {
      const res = await fetch(forceRefresh ? '/api/india-news?refresh=1' : '/api/india-news');
      if (res.ok) {
        const data: IndiaNewsPayload = await res.json();
        setIndiaNews(data);
      }
    } catch {
      // Non-blocking background market feed
    } finally {
      setNewsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIndiaNews(false);
    const timer = window.setInterval(() => {
      loadIndiaNews(true);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [loadIndiaNews]);

  // Global Cmd/Ctrl+K Command Palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Smooth cursor-light tracking + scroll choreography
  useEffect(() => {
    let rafId = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
      motionRef.current.pointerX = nx;
      motionRef.current.pointerY = ny;
      cursorPosRef.current.tx = e.clientX;
      cursorPosRef.current.ty = e.clientY;
    };

    const handleScroll = () => {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const progress = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      motionRef.current.scrollProgress = progress;
      if (scrollProgressBarRef.current) {
        scrollProgressBarRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
      }

      if (window.scrollY < 160) {
        setActiveChapter(0);
        return;
      }
      const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'));
      const pivot = window.innerHeight * 0.35;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (const sec of sections) {
        const rect = sec.getBoundingClientRect();
        const dist = Math.abs(rect.top - pivot);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = Number(sec.getAttribute('data-chapter-idx') || 0);
        }
      }
      setActiveChapter(bestIdx);
    };

    const tickCursor = () => {
      const cp = cursorPosRef.current;
      cp.x += (cp.tx - cp.x) * 0.16;
      cp.y += (cp.ty - cp.y) * 0.16;
      if (cursorBeaconRef.current) {
        cursorBeaconRef.current.style.transform = `translate3d(${cp.x}px, ${cp.y}px, 0)`;
      }
      rafId = requestAnimationFrame(tickCursor);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    rafId = requestAnimationFrame(tickCursor);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('scroll', handleScroll);
      cancelAnimationFrame(rafId);
    };
  }, []);

  // Scroll-reveal animation observer (re-attaches whenever returning from News view)
  useEffect(() => {
    if (loading || !snapshot || viewMode !== 'treasury') return;
    const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute('data-visible', 'true');
          }
        }
      },
      { threshold: 0.08 }
    );
    sections.forEach((sec) => observer.observe(sec));
    return () => observer.disconnect();
  }, [loading, snapshot, viewMode]);

  const activeTheme = useMemo(() => {
    const themeId = snapshot?.habits?.selected_theme || 'aurora-calm';
    const base = THEMES.find((t) => t.id === themeId) || THEMES[0];
    return customAccent ? { ...base, accent: customAccent } : base;
  }, [snapshot?.habits?.selected_theme, customAccent]);

  useEffect(() => {
    document.documentElement.style.setProperty('--accent', activeTheme.accent);
    document.documentElement.style.setProperty('--accent-2', activeTheme.accentSecondary);
    document.documentElement.style.setProperty('--bg-deep', activeTheme.bgDeep);
  }, [activeTheme]);

  const scrollToChapter = (id: string) => {
    setMobileMenuOpen(false);
    if (id === 'india-news') {
      setViewMode('news');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (viewMode !== 'treasury') {
      setViewMode('treasury');
      setTimeout(() => {
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
      return;
    }
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleOpenNewsPage = (article?: IndiaNewsItem) => {
    setMobileMenuOpen(false);
    if (article) setSelectedNewsArticle(article);
    setViewMode('news');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const showNotice = useCallback(
    (title: string, message: string, severity: 'celebration' | 'warning' | 'alarm' | 'info' = 'info') => {
      setToast({ title, message, severity });
      if (severity === 'celebration' || severity === 'warning' || severity === 'alarm') {
        playChime(severity, soundEnabled);
      }
    },
    [soundEnabled]
  );

  const handleSaveTransaction = async (payload: {
    id?: number;
    type: TransactionType;
    amount: number;
    category: string;
    title: string;
    notes: string;
    occurred_at: string;
  }) => {
    if (!authUser) {
      setSnapshot((prev) => (prev ? guestSaveTransaction(prev, payload) : prev));
      showNotice(
        'Guest Preview (Not Saved)',
        `Updated "${payload.title}" (${formatINR(payload.amount, 2)}) in session only. Sign in to save to MongoDB Atlas.`,
        'warning'
      );
      return;
    }

    const isEdit = Boolean(payload.id);
    const url = isEdit ? `/api/transactions/${payload.id}` : '/api/transactions';
    const method = isEdit ? 'PATCH' : 'POST';

    const res = await authFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Failed to save transaction');
    }
    const data = await res.json();
    setSnapshot(data.snapshot);

    if (data.budgetCheck?.alertsTriggered?.length > 0) {
      const firstAlert = data.budgetCheck.alertsTriggered[0];
      showNotice(firstAlert.title, firstAlert.message, firstAlert.severity);
    } else if (!isEdit) {
      showNotice(
        'Saved to MongoDB Atlas',
        `"${payload.title}" (${formatINR(payload.amount, 2)}) · Streak: ${data.snapshot.habits.current_streak}d`,
        'celebration'
      );
    }
  };

  const handleVoidTransaction = async (tx: Transaction) => {
    if (!authUser) {
      setSnapshot((prev) => (prev ? guestVoidTransaction(prev, tx) : prev));
      showNotice('Guest Preview', `Voided "${tx.title}" temporarily (sign in to save).`, 'info');
      return;
    }
    const res = await authFetch(`/api/transactions/${tx.id}/void`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      showNotice('Entry Voided', `Preserved "${tx.title}" in SHA-256 audit log.`, 'info');
    }
  };

  const handleRunDailyCheck = async () => {
    if (!authUser) {
      showNotice(
        'Guest Pace Check',
        `Today's guest spend is ${formatINR(snapshot?.totals.dailySpend || 0, 2)} of ${formatINR(snapshot?.budget.daily_limit || 950)}. Sign in to log checks in MongoDB.`,
        'info'
      );
      return;
    }
    const res = await authFetch('/api/budget/daily-check', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      const triggered = data.checkResult?.alertsTriggered || [];
      if (triggered.length > 0) {
        showNotice(triggered[0].title, triggered[0].message, triggered[0].severity);
      } else {
        showNotice(
          'Daily Budget Check Passed',
          `Today's spend (${formatINR(data.checkResult.daily.spend, 2)}) is calmly within your ${formatINR(data.checkResult.daily.limit)} limit.`,
          'celebration'
        );
      }
    }
  };

  const handleUpdateBudget = async (payload: Record<string, unknown>) => {
    if (!authUser) {
      setSnapshot((prev) => (prev ? { ...prev, budget: { ...prev.budget, ...payload } } : prev));
      showNotice('Guest Preview', 'Targets updated temporarily. Sign in to save to MongoDB.', 'warning');
      return;
    }
    const res = await authFetch('/api/budget', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      showNotice('Budget Targets Updated', 'Daily pace threshold recalibrated.', 'info');
    }
  };

  const handleAckAlert = async (id: number) => {
    if (!authUser) {
      setSnapshot((prev) =>
        prev ? { ...prev, alerts: prev.alerts.map((a) => (a.id === id ? { ...a, acknowledged: 1 } : a)) } : prev
      );
      return;
    }
    const res = await authFetch(`/api/alerts/${id}/ack`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
    }
  };

  const handleAckAllAlerts = async () => {
    if (!authUser) {
      setSnapshot((prev) => (prev ? { ...prev, alerts: prev.alerts.map((a) => ({ ...a, acknowledged: 1 })) } : prev));
      return;
    }
    const res = await authFetch('/api/alerts/ack-all', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
    }
  };

  const handlePayRecurring = async (id: number) => {
    if (!authUser) {
      const rec = snapshot?.recurringPayments.find((r) => r.id === id);
      if (rec) {
        setSnapshot((prev) =>
          prev
            ? guestSaveTransaction(prev, {
                type: 'expense',
                amount: rec.amount,
                category: rec.category,
                title: `${rec.title} (Guest)`,
                notes: 'Guest preview (not saved)',
                occurred_at: prev.today,
              })
            : prev
        );
        showNotice('Guest Preview', `Marked "${rec.title}" paid in session only.`, 'warning');
      }
      return;
    }
    const res = await authFetch(`/api/recurring/${id}/pay`, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      showNotice('Recurring Bill Paid', 'Transaction logged and next due date advanced.', 'celebration');
    }
  };

  const handleCreateRecurring = async (payload: {
    title: string;
    amount: number;
    category: string;
    cadence: 'weekly' | 'monthly' | 'yearly';
    next_due_date: string;
    alert_days_before: number;
  }) => {
    if (!authUser) {
      showNotice('Sign In Required to Persist', 'Recurring bill schedules save permanently when signed in.', 'warning');
      setAuthModalOpen(true);
      return;
    }
    const res = await authFetch('/api/recurring', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      showNotice('Recurring Bill Scheduled', `Added alert for "${payload.title}".`, 'info');
    }
  };

  const handleContributeGoal = async (goalId: number, amount: number) => {
    if (!authUser) {
      setSnapshot((prev) => (prev ? guestContributeGoal(prev, goalId, amount) : prev));
      showNotice('Guest Preview', `Added ${formatINR(amount, 2)} in session only (sign in to save).`, 'warning');
      return;
    }
    const res = await authFetch(`/api/goals/${goalId}/contribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount }),
    });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      showNotice('Savings Goal Funded', `Added ${formatINR(amount, 2)} and saved to MongoDB Atlas.`, 'celebration');
    }
  };

  const handleCreateGoal = async (payload: {
    name: string;
    target_amount: number;
    current_amount: number;
    color: string;
  }) => {
    if (!authUser) {
      showNotice('Sign In Required to Persist', 'Create a free account or sign in with Google to save custom goals.', 'warning');
      setAuthModalOpen(true);
      return;
    }
    const res = await authFetch('/api/goals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
      showNotice('Goal Created', `Started savings target "${payload.name}".`, 'celebration');
    }
  };

  const handleUpdatePreferences = async (prefs: { selected_avatar?: string; selected_theme?: string }) => {
    if (!authUser) {
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              habits: {
                ...prev.habits,
                selected_avatar: prefs.selected_avatar || prev.habits.selected_avatar,
                selected_theme: prefs.selected_theme || prev.habits.selected_theme,
              },
            }
          : prev
      );
      return;
    }
    const res = await authFetch('/api/habits/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    });
    if (res.ok) {
      const data = await res.json();
      setSnapshot(data.snapshot);
    }
  };

  const handleLogout = async () => {
    await authFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem('lombard_token');
    localStorage.removeItem('gildhall_token');
    setAuthToken(null);
    setAuthUser(null);
    showNotice('Signed Out', 'Switched to Guest Sandbox (changes will not be saved).', 'info');
  };

  const handleExportLedgerCsv = () => {
    if (!snapshot) return;
    const header = ['ID', 'Date', 'Type', 'Category', 'Title', 'Amount (INR)', 'Status', 'Notes'];
    const rows = snapshot.transactions.map((t) => [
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
    showNotice('Statement Exported', 'Downloaded ledger statement as CSV.', 'info');
  };

  if (loading) {
    return (
      <div className="loading-screen">
        <Sparkles size={24} className="spin-slow" />
        <p>Loading Lombard Treasury &amp; MongoDB ledger...</p>
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className="loading-screen">
        <h2>Unable to load Lombard</h2>
        <p>{error || 'Unknown error'}</p>
        <button type="button" className="btn-primary" onClick={loadDashboard}>
          Retry Connection
        </button>
      </div>
    );
  }

  const dailyPct = snapshot.budget.daily_limit > 0 ? (snapshot.totals.dailySpend / snapshot.budget.daily_limit) * 100 : 0;
  const unackCount = snapshot.alerts.filter((a) => !a.acknowledged).length;
  const currentChapter = CHAPTERS[activeChapter] || CHAPTERS[0];

  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const greetingName = authUser?.name ? authUser.name.split(' ')[0] : 'Workspace';
  const savingsRatePct =
    snapshot.totals.totalIncome > 0
      ? Math.max(0, ((snapshot.totals.totalIncome - snapshot.totals.totalExpense) / snapshot.totals.totalIncome) * 100)
      : 0;
  const totalCommittedReserves = snapshot.savingsGoals.reduce((sum, g) => sum + g.current_amount, 0);
  const healthScore = Math.round(
    Math.min(
      100,
      Math.max(
        25,
        42 +
          Math.min(28, savingsRatePct * 0.55) +
          (dailyPct <= 80 ? 18 : dailyPct <= 100 ? 10 : 0) +
          Math.min(12, snapshot.habits.current_streak * 2)
      )
    )
  );

  return (
    <div className="editorial-root">
      {/* Scroll Choreography Progress Hairline */}
      <div ref={scrollProgressBarRef} className="scroll-progress-bar" aria-hidden="true" />
      {/* Cursor-Reactive Studio Light Halo */}
      <div ref={cursorBeaconRef} className="cursor-beacon" aria-hidden="true" />

      {/* Persistent Fixed 3D WebGL Background Stage */}
      <div className="fixed-3d-backdrop">
        <AtmosphericGrid3D
          transactions={snapshot.transactions}
          categoryBreakdown={snapshot.categoryBreakdown}
          zoomThreshold={zoomThreshold}
          onZoomThresholdChange={setZoomThreshold}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          onEditTransaction={(tx) => {
            setEditingTx(tx);
            setModalOpen(true);
          }}
          onVoidTransaction={handleVoidTransaction}
          theme={activeTheme}
          netBalance={snapshot.totals.netBalance}
          dailyPacePct={dailyPct}
          motionRef={motionRef}
          showDock={activeChapter === 0}
        />
      </div>

      {/* Enterprise Navigation Bar */}
      <header className="editorial-nav">
        <nav className="nav-links" aria-label="Sections">
          {CHAPTERS.map((ch, idx) => (
            <button
              key={ch.id}
              type="button"
              className={`nav-link-btn ${viewMode === 'treasury' && activeChapter === idx ? 'nav-link-active' : ''}`}
              onClick={() => scrollToChapter(ch.id)}
            >
              <span>{ch.label}</span>
            </button>
          ))}
          <button
            type="button"
            className={`nav-link-btn nav-news-tab ${viewMode === 'news' ? 'nav-link-active' : ''}`}
            onClick={() => handleOpenNewsPage()}
          >
            <Newspaper size={11} />
            <span>India News</span>
          </button>
        </nav>

        <button type="button" className="crest-center" onClick={() => scrollToChapter('hero')}>
          <span className="brand-mark" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <rect x="2" y="2" width="3.5" height="12" fill="currentColor" />
              <rect x="7.5" y="10.5" width="6.5" height="3.5" fill="currentColor" />
            </svg>
          </span>
          <div className="crest-titles">
            <span className="crest-name">Lombard</span>
            <span className="crest-chapter-morph">{viewMode === 'news' ? 'India Economy' : currentChapter.label}</span>
          </div>
        </button>

        <div className="top-actions">
          <button
            type="button"
            className="cmd-trigger-btn"
            onClick={() => setCmdOpen(true)}
            title="Open Command Palette (Ctrl+K)"
          >
            <Search size={13} />
            <span>Search</span>
            <kbd>⌘K</kbd>
          </button>

          <div className="nav-kpi">
            <span>{formatINR(snapshot.totals.netBalance)}</span>
            <small className={dailyPct >= 95 ? 'text-expense' : dailyPct >= 80 ? 'text-warn' : 'text-income'}>
              {dailyPct.toFixed(0)}% daily cap
            </small>
          </div>

          <div className="theme-picker-wrap">
            <button
              type="button"
              className={`icon-btn ${themeMenuOpen ? 'dock-btn-active' : ''}`}
              onClick={() => setThemeMenuOpen((v) => !v)}
              title="Customize colors & theme"
            >
              <Palette size={15} />
            </button>
            {themeMenuOpen && (
              <div className="top-theme-popover">
                <div className="threshold-header">
                  <span>Color Palette</span>
                  <button type="button" className="link-btn" onClick={() => setThemeMenuOpen(false)}>
                    Done
                  </button>
                </div>
                <div className="top-theme-list">
                  {THEMES.map((t) => {
                    const active = snapshot.habits.selected_theme === t.id && !customAccent;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`theme-chip ${active ? 'theme-chip-active' : ''}`}
                        onClick={() => {
                          setCustomAccent(null);
                          handleUpdatePreferences({ selected_theme: t.id });
                        }}
                      >
                        <span className="theme-swatch" style={{ backgroundColor: t.accent }} />
                        <div className="theme-chip-info">
                          <strong>{t.name}</strong>
                          <small>{t.subtitle}</small>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <label className="custom-color-row">
                  <span>Custom Accent Color</span>
                  <input type="color" value={activeTheme.accent} onChange={(e) => setCustomAccent(e.target.value)} />
                </label>
              </div>
            )}
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={() => scrollToChapter('safeguards')}
            title="View active budget & bill alerts"
          >
            <Bell size={15} />
            {unackCount > 0 && <span className="notif-badge">{unackCount}</span>}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setSoundEnabled((s) => !s)}
            title={soundEnabled ? 'Mute gentle chimes' : 'Enable gentle chimes'}
          >
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>

          {authUser ? (
            <div className="auth-user-pill" title={`Signed in as ${authUser.email} — Saved in MongoDB Atlas`}>
              <User size={12} />
              <span>{authUser.name}</span>
              <button type="button" onClick={handleLogout} title="Sign Out">
                <LogOut size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-mini auth-guest-btn"
              onClick={() => setAuthModalOpen(true)}
              title="Guest mode changes are temporary. Sign in to save to MongoDB Atlas."
            >
              <User size={13} />
              <span>Guest · Sign In</span>
            </button>
          )}

          <button type="button" className="btn-mini desktop-only-action" onClick={() => setScannerOpen(true)} title="Scan UPI QR or Merchant">
            <QrCode size={14} />
            <span>Scan QR</span>
          </button>

          <button
            type="button"
            className="btn-primary desktop-only-action"
            onClick={() => {
              setEditingTx(null);
              setModalOpen(true);
            }}
          >
            <Plus size={14} />
            <span>Log Entry</span>
          </button>

          <button
            type="button"
            className={`icon-btn mobile-menu-btn ${mobileMenuOpen ? 'dock-btn-active' : ''}`}
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
          </button>
        </div>
      </header>

      {/* Mobile Slide-Down Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="mobile-drawer" role="dialog" aria-label="Mobile menu">
          <div className="mobile-drawer-kpi">
            <div>
              <span>Net Liquidity</span>
              <strong>{formatINR(snapshot.totals.netBalance, 2)}</strong>
            </div>
            <div>
              <span>Daily Cap</span>
              <strong className={dailyPct >= 95 ? 'text-expense' : 'text-income'}>{dailyPct.toFixed(0)}%</strong>
            </div>
          </div>

          <div className="mobile-drawer-links">
            {CHAPTERS.map((ch, idx) => (
              <button
                key={ch.id}
                type="button"
                className={viewMode === 'treasury' && activeChapter === idx ? 'mobile-link-active' : ''}
                onClick={() => scrollToChapter(ch.id)}
              >
                <span>{ch.label}</span>
                <ArrowUpRight size={13} />
              </button>
            ))}
            <button
              type="button"
              className={viewMode === 'news' ? 'mobile-link-active' : ''}
              onClick={() => handleOpenNewsPage()}
            >
              <span>India Economy News</span>
              <ArrowUpRight size={13} />
            </button>
          </div>

          <div className="mobile-drawer-actions">
            <button type="button" className="btn-mini" onClick={() => { setMobileMenuOpen(false); handleExportLedgerCsv(); }}>
              <span>Export CSV</span>
            </button>
            <button type="button" className="btn-mini" onClick={() => { setMobileMenuOpen(false); setCmdOpen(true); }}>
              <Search size={13} />
              <span>Command Search</span>
            </button>
            {authUser ? (
              <button type="button" className="btn-mini" onClick={() => { setMobileMenuOpen(false); handleLogout(); }}>
                <LogOut size={13} />
                <span>Sign Out ({authUser.name})</span>
              </button>
            ) : (
              <button type="button" className="btn-primary" onClick={() => { setMobileMenuOpen(false); setAuthModalOpen(true); }}>
                <User size={13} />
                <span>Sign In / Sync</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Thumb-Friendly Mobile Bottom Navigation Bar */}
      <nav className="mobile-bottom-bar" aria-label="Mobile quick navigation">
        <button
          type="button"
          className={viewMode === 'treasury' && activeChapter === 0 ? 'mob-tab-active' : ''}
          onClick={() => scrollToChapter('hero')}
        >
          <Home size={16} />
          <span>Overview</span>
        </button>
        <button
          type="button"
          className={viewMode === 'treasury' && activeChapter === 1 ? 'mob-tab-active' : ''}
          onClick={() => scrollToChapter('rhythm')}
        >
          <BarChart3 size={16} />
          <span>Cashflow</span>
        </button>
        <button
          type="button"
          className={viewMode === 'news' ? 'mob-tab-active' : ''}
          onClick={() => handleOpenNewsPage()}
        >
          <Newspaper size={16} />
          <span>India News</span>
        </button>
        <button type="button" onClick={() => setScannerOpen(true)}>
          <QrCode size={16} />
          <span>Scan QR</span>
        </button>
        <button
          type="button"
          className="mob-tab-primary"
          onClick={() => {
            setEditingTx(null);
            setModalOpen(true);
          }}
        >
          <Plus size={16} />
          <span>Log</span>
        </button>
      </nav>

      {/* Toast Notification Banner */}
      {toast && (
        <div className={`toast-banner toast-${toast.severity}`}>
          <div>
            <strong>{toast.title}</strong>
            <span>{toast.message}</span>
          </div>
          <button type="button" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {viewMode === 'treasury' && (
        <SideNewsTicker
          news={indiaNews}
          loading={newsLoading}
          onRefresh={() => loadIndiaNews(true)}
          onOpenFullPage={handleOpenNewsPage}
        />
      )}

      {viewMode === 'news' ? (
        <IndiaNewsPage
          news={indiaNews}
          loading={newsLoading}
          selectedArticle={selectedNewsArticle}
          onSelectArticle={setSelectedNewsArticle}
          onRefresh={() => loadIndiaNews(true)}
          onBackToTreasury={() => setViewMode('treasury')}
        />
      ) : (
      /* Scrollytelling Editorial Flow */
      <main className="scrolly-flow">
        {/* CHAPTER 01: Executive Hero & Interactive 3D Cluster Map */}
        <section id="hero" data-chapter="hero" data-chapter-idx={0} data-visible="true" className="hero-stage">
          <div className="hero-headline-overlay">
            <div className="hero-greeting-row">
              <span className="greeting-pill">
                {timeGreeting} · {greetingName}
              </span>
              <span className="health-score-chip" title="Composite liquidity, pace control & active logging cadence">
                Liquidity Index {healthScore}/100
              </span>
            </div>
            <h1 className="hero-serif">
              Liquidity at a glance.
              <span>Zero manual drift.</span>
            </h1>
            <p className="hero-sub">
              Real-time INR cashflow, UPI settlement tracking, and category allocation across linked accounts.
            </p>
          </div>

          <button type="button" className="scroll-cue" onClick={() => scrollToChapter('rhythm')}>
            <span>Overview &amp; Accounts</span>
            <ArrowDown size={13} />
          </button>
        </section>

        {/* Enterprise Verdict & Linked Accounts Bar */}
        <section className="accounts-verdict-bar" aria-label="Accounts summary">
          <div className="accounts-verdict-grid">
            <div className={`account-tile ${snapshot.totals.netBalance >= 0 ? 'tile-state-surplus' : 'tile-state-alarm'}`}>
              <div className="account-tile-head">
                <span>Primary Operating · ••4821</span>
                <Landmark size={13} />
              </div>
              <strong className="metric-primary">{formatINR(snapshot.totals.netBalance, 2)}</strong>
              <small className="text-income">+{savingsRatePct.toFixed(0)}% net retention ratio</small>
            </div>

            <div className={`account-tile ${dailyPct >= 95 ? 'tile-state-alarm' : dailyPct >= 80 ? 'tile-state-warn' : 'tile-state-upi'}`}>
              <div className="account-tile-head">
                <span>UPI Settlement · @lombard.upi</span>
                <QrCode size={13} />
              </div>
              <strong className="metric-primary">{formatINR(snapshot.totals.dailySpend, 2)}</strong>
              <small className={dailyPct >= 95 ? 'text-expense' : dailyPct >= 80 ? 'text-warn' : 'metric-muted-sub'}>
                of {formatINR(snapshot.budget.daily_limit)} daily threshold
              </small>
            </div>

            <div className="account-tile tile-state-reserve">
              <div className="account-tile-head">
                <span>Committed Goal Reserves</span>
                <Wallet size={13} />
              </div>
              <strong className="metric-primary">{formatINR(totalCommittedReserves)}</strong>
              <small className="metric-muted-sub">{snapshot.savingsGoals.length} active capital targets</small>
            </div>

            <div
              className={`account-tile ${
                snapshot.budget.monthly_limit > 0 && snapshot.totals.monthlySpend / snapshot.budget.monthly_limit >= 0.95
                  ? 'tile-state-alarm'
                  : snapshot.budget.monthly_limit > 0 && snapshot.totals.monthlySpend / snapshot.budget.monthly_limit >= 0.75
                    ? 'tile-state-warn'
                    : 'tile-state-calm'
              }`}
            >
              <div className="account-tile-head">
                <span>Monthly Operating Outflow</span>
                <Activity size={13} />
              </div>
              <strong className="metric-primary">{formatINR(snapshot.totals.monthlySpend, 2)}</strong>
              <small className="metric-muted-sub">
                {snapshot.habits.current_streak}d active logging cadence
              </small>
            </div>
          </div>
        </section>

        {/* CHAPTER 02: Asymmetric Split — Weekly Cashflow & 14-Day Curve */}
        <section id="rhythm" data-chapter="rhythm" data-chapter-idx={1} className="editorial-section">
          <div className="split-grid">
            <div className="editorial-copy-pane">
              <span className="section-index">Cashflow Analytics</span>
              <h2 className="section-serif">
                Weekly cashflow velocity
                <br />
                and spend curve.
              </h2>
              <p className="section-body">
                Monitor 7-day settlement inflows against operating expenses and scrub across the 14-day ledger curve to catch variance early.
              </p>

              <div className="editorial-stat-strip">
                <div>
                  <span>NET LIQUIDITY</span>
                  <strong>{formatINR(snapshot.totals.netBalance, 2)}</strong>
                </div>
                <div>
                  <span>DAILY SPEND</span>
                  <strong className={dailyPct >= 95 ? 'text-expense' : 'text-income'}>
                    {formatINR(snapshot.totals.dailySpend)} / {formatINR(snapshot.budget.daily_limit)}
                  </strong>
                </div>
                <div>
                  <span>STREAK CYCLES</span>
                  <strong>
                    <Flame size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> {snapshot.habits.three_day_counter}× ({snapshot.habits.current_streak}d)
                  </strong>
                </div>
              </div>

              <div className="editorial-cta-row">
                <button
                  type="button"
                  className="btn-outlined"
                  onClick={() => {
                    setEditingTx(null);
                    setModalOpen(true);
                  }}
                >
                  <span>Log Transaction</span>
                  <ArrowUpRight size={14} />
                </button>
                <button type="button" className="btn-outlined-muted" onClick={() => setScannerOpen(true)}>
                  <span>Scan UPI QR</span>
                </button>
              </div>

              <figure className="editorial-photo-frame">
                <img src="/images/atelier.jpg" alt="Lombard executive desk and operating instruments" loading="lazy" />
                <figcaption>
                  <span>Operating Desk</span>
                  <small>Structured cashflow settlement across primary accounts</small>
                </figcaption>
              </figure>
            </div>

            <div className="editorial-visual-pane">
              <ChartsPanel
                categoryBreakdown={snapshot.categoryBreakdown}
                spendingTrend={snapshot.spendingTrend}
                weeklySummary={snapshot.weeklySummary}
                budget={snapshot.budget}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
                mode="weekly-trend"
              />
            </div>
          </div>
        </section>

        {/* CHAPTER 03: Reversed Split — Category Architecture */}
        <section id="categories" data-chapter="categories" data-chapter-idx={2} className="editorial-section editorial-section-alt">
          <div className="split-grid split-reversed">
            <div className="editorial-visual-pane">
              <ChartsPanel
                categoryBreakdown={snapshot.categoryBreakdown}
                spendingTrend={snapshot.spendingTrend}
                weeklySummary={snapshot.weeklySummary}
                budget={snapshot.budget}
                selectedCategory={selectedCategory}
                onSelectCategory={(cat) => {
                  setSelectedCategory(cat);
                  if (cat) scrollToChapter('hero');
                }}
                mode="categories"
              />
            </div>

            <div className="editorial-copy-pane">
              <span className="section-index">Category Distribution</span>
              <h2 className="section-serif">
                Capital allocation
                <br />
                by category.
              </h2>
              <p className="section-body">
                Break down outflows across housing, dining, transit, and utilities. Click any segment to isolate its underlying entries in the interactive 3D matrix.
              </p>

              <div className="editorial-cta-row">
                <button
                  type="button"
                  className="btn-outlined"
                  onClick={() => {
                    scrollToChapter('hero');
                  }}
                >
                  <span>Inspect 3D Matrix</span>
                  <ArrowUpRight size={14} />
                </button>
              </div>

              <figure className="editorial-photo-frame">
                <img src="/images/prism.jpg" alt="Architectural prism indexing Lombard expense buckets" loading="lazy" />
                <figcaption>
                  <span>Allocation Index</span>
                  <small>Weighted Indian Rupee flows across 10 ledger categories</small>
                </figcaption>
              </figure>
            </div>
          </div>
        </section>

        {/* CHAPTER 04: Interactive Savings Forecast & Capital Simulator */}
        <section id="oracle" data-chapter="oracle" data-chapter-idx={3} className="editorial-section">
          <div className="section-banner-head">
            <span className="section-index">Capital Forecast</span>
            <h2 className="section-serif">Forward Savings &amp; Compounding Model</h2>
          </div>

          <div className="oracle-container">
            <WealthOraclePanel
              snapshot={snapshot}
              onQuickLog={handleSaveTransaction}
              onContributeGoal={handleContributeGoal}
            />
          </div>
        </section>

        {/* CHAPTER 05: Controls, Recurring Schedules & Reserve Goals */}
        <section id="safeguards" data-chapter="safeguards" data-chapter-idx={4} className="editorial-section editorial-section-alt">
          <div className="section-banner-head">
            <span className="section-index">Treasury Controls</span>
            <h2 className="section-serif">Budget Thresholds, Schedules &amp; Reserves</h2>
          </div>

          <div className="split-grid split-top-align">
            <div className="editorial-visual-pane">
              <LedgerAndAlertsPanel
                totals={snapshot.totals}
                budget={snapshot.budget}
                alerts={snapshot.alerts}
                recurringPayments={snapshot.recurringPayments}
                transactions={snapshot.transactions}
                auditLog={snapshot.auditLog}
                auditChainStatus={snapshot.auditChainStatus}
                categories={snapshot.categories}
                selectedCategory={selectedCategory}
                onRunDailyCheck={handleRunDailyCheck}
                onUpdateBudget={handleUpdateBudget}
                onAckAlert={handleAckAlert}
                onAckAllAlerts={handleAckAllAlerts}
                onPayRecurring={handlePayRecurring}
                onCreateRecurring={handleCreateRecurring}
                onEditTransaction={(tx) => {
                  setEditingTx(tx);
                  setModalOpen(true);
                }}
                onVoidTransaction={handleVoidTransaction}
                mode="alerts-bills"
              />
            </div>

            <div className="editorial-visual-pane">
              <figure className="editorial-photo-frame editorial-photo-banner">
                <img src="/images/travel.jpg" alt="Lombard reserve planning studio study" loading="lazy" />
                <figcaption>
                  <span>Capital Reserves</span>
                  <small>Dedicated goal buckets funded on your recurring schedule</small>
                </figcaption>
              </figure>
              <HabitAndGoalsPanel
                habits={snapshot.habits}
                savingsGoals={snapshot.savingsGoals}
                onContributeGoal={handleContributeGoal}
                onCreateGoal={handleCreateGoal}
                onUpdatePreferences={handleUpdatePreferences}
              />
            </div>
          </div>
        </section>

        {/* CHAPTER 06: Auditable Ledger & Statement Vault */}
        <section id="ledger" data-chapter="ledger" data-chapter-idx={5} className="editorial-section editorial-finale">
          <div className="finale-header">
            <span className="section-index">Audit &amp; Settlement</span>
            <h2 className="finale-serif">
              Complete Transaction Ledger
            </h2>
            <p className="finale-sub">
              Every creation, update, goal allocation, and void is hash-chained in SHA-256 and persisted directly to MongoDB Atlas.
            </p>
          </div>

          <div className="finale-ledger-wrap">
            <LedgerAndAlertsPanel
              totals={snapshot.totals}
              budget={snapshot.budget}
              alerts={snapshot.alerts}
              recurringPayments={snapshot.recurringPayments}
              transactions={snapshot.transactions}
              auditLog={snapshot.auditLog}
              auditChainStatus={snapshot.auditChainStatus}
              categories={snapshot.categories}
              selectedCategory={selectedCategory}
              onRunDailyCheck={handleRunDailyCheck}
              onUpdateBudget={handleUpdateBudget}
              onAckAlert={handleAckAlert}
              onAckAllAlerts={handleAckAllAlerts}
              onPayRecurring={handlePayRecurring}
              onCreateRecurring={handleCreateRecurring}
              onEditTransaction={(tx) => {
                setEditingTx(tx);
                setModalOpen(true);
              }}
              onVoidTransaction={handleVoidTransaction}
              mode="ledger"
            />
          </div>

          <footer className="editorial-footer">
            <span>LOMBARD · PERSONAL TREASURY &amp; UPI LEDGER</span>
            <span>BUILT BY NEERAJ YADAV · +91 84460 64681 · neerajjyadavv11@gmail.com</span>
            <button type="button" className="link-btn" onClick={() => scrollToChapter('hero')}>
              Back to Top ↑
            </button>
          </footer>
        </section>
      </main>
      )}

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        chapters={[...CHAPTERS, { id: 'india-news', label: 'India Economy News' }]}
        categories={snapshot.categories}
        authenticated={Boolean(authUser)}
        onNavigate={scrollToChapter}
        onNewTransaction={() => {
          setEditingTx(null);
          setModalOpen(true);
        }}
        onOpenScanner={() => setScannerOpen(true)}
        onRunDailyCheck={handleRunDailyCheck}
        onExportCsv={handleExportLedgerCsv}
        onToggleThemes={() => setThemeMenuOpen((v) => !v)}
        onOpenAuth={() => setAuthModalOpen(true)}
        onFilterCategory={setSelectedCategory}
      />

      <TransactionModal
        open={modalOpen}
        editingTx={editingTx}
        categories={snapshot.categories}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
        }}
        onSave={handleSaveTransaction}
      />

      <ScannerModal
        open={scannerOpen}
        categories={snapshot.categories}
        onClose={() => setScannerOpen(false)}
        onLogAnalyzed={handleSaveTransaction}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={({ token, user, snapshot: nextSnap }) => {
          localStorage.setItem('lombard_token', token);
          setAuthToken(token);
          setAuthUser(user);
          setSnapshot(nextSnap);
          showNotice(
            `Welcome, ${user.name}`,
            'Your treasury is now synced and saved permanently to MongoDB Atlas.',
            'celebration'
          );
        }}
      />
    </div>
  );
};

export default App;
