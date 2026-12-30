import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  ArrowRight,
  Plus,
  QrCode,
  Download,
  RefreshCw,
  Palette,
  User,
  Layers,
  X,
} from 'lucide-react';
import type { CategoryMeta } from '../types';

export interface CommandItem {
  id: string;
  group: 'Navigation' | 'Actions' | 'Categories';
  label: string;
  hint?: string;
  icon: 'nav' | 'plus' | 'qr' | 'csv' | 'check' | 'theme' | 'user' | 'cat';
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  chapters: Array<{ id: string; label: string }>;
  categories: CategoryMeta[];
  authenticated: boolean;
  onNavigate: (chapterId: string) => void;
  onNewTransaction: () => void;
  onOpenScanner: () => void;
  onRunDailyCheck: () => void;
  onExportCsv: () => void;
  onToggleThemes: () => void;
  onOpenAuth: () => void;
  onFilterCategory: (cat: string | null) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  chapters,
  categories,
  authenticated,
  onNavigate,
  onNewTransaction,
  onOpenScanner,
  onRunDailyCheck,
  onExportCsv,
  onToggleThemes,
  onOpenAuth,
  onFilterCategory,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const actions: CommandItem[] = [
      {
        id: 'act-new-tx',
        group: 'Actions',
        label: 'Log New Transaction',
        hint: 'Expense or income entry',
        icon: 'plus',
        onSelect: onNewTransaction,
      },
      {
        id: 'act-qr',
        group: 'Actions',
        label: 'Scan UPI QR or Receipt',
        hint: 'Instant merchant parse',
        icon: 'qr',
        onSelect: onOpenScanner,
      },
      {
        id: 'act-check',
        group: 'Actions',
        label: 'Run Daily Budget Check',
        hint: 'Evaluate today vs target cap',
        icon: 'check',
        onSelect: onRunDailyCheck,
      },
      {
        id: 'act-csv',
        group: 'Actions',
        label: 'Export Ledger to CSV',
        hint: 'Download filtered statement',
        icon: 'csv',
        onSelect: onExportCsv,
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: 'Switch Color Palette',
        hint: 'Customize workspace accent',
        icon: 'theme',
        onSelect: onToggleThemes,
      },
      {
        id: 'act-auth',
        group: 'Actions',
        label: authenticated ? 'Manage Account Session' : 'Sign In / Save to Cloud',
        hint: authenticated ? 'Connected to Atlas' : 'Sync data permanently',
        icon: 'user',
        onSelect: onOpenAuth,
      },
    ];

    const navItems: CommandItem[] = chapters.map((ch) => ({
      id: `nav-${ch.id}`,
      group: 'Navigation',
      label: `Go to ${ch.label}`,
      hint: 'Jump to section',
      icon: 'nav',
      onSelect: () => onNavigate(ch.id),
    }));

    const catItems: CommandItem[] = [
      {
        id: 'cat-all',
        group: 'Categories',
        label: 'Show All Categories in 3D View',
        hint: 'Clear category filter',
        icon: 'cat',
        onSelect: () => {
          onFilterCategory(null);
          onNavigate('hero');
        },
      },
      ...categories.map((cat) => ({
        id: `cat-${cat.id}`,
        group: 'Categories' as const,
        label: `Inspect ${cat.id}`,
        hint: cat.type === 'income' ? 'Income stream' : 'Expense bucket',
        icon: 'cat' as const,
        onSelect: () => {
          onFilterCategory(cat.id);
          onNavigate('hero');
        },
      })),
    ];

    return [...actions, ...navItems, ...catItems];
  }, [
    authenticated,
    categories,
    chapters,
    onExportCsv,
    onFilterCategory,
    onNavigate,
    onNewTransaction,
    onOpenAuth,
    onOpenScanner,
    onRunDailyCheck,
    onToggleThemes,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 12);
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.hint && item.hint.toLowerCase().includes(q))
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const renderIcon = (icon: CommandItem['icon']) => {
    switch (icon) {
      case 'plus':
        return <Plus size={14} />;
      case 'qr':
        return <QrCode size={14} />;
      case 'csv':
        return <Download size={14} />;
      case 'check':
        return <RefreshCw size={14} />;
      case 'theme':
        return <Palette size={14} />;
      case 'user':
        return <User size={14} />;
      case 'cat':
        return <Layers size={14} />;
      default:
        return <ArrowRight size={14} />;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      filtered[activeIdx].onSelect();
      onClose();
    }
  };

  return (
    <div className="modal-backdrop cmd-backdrop" onClick={onClose}>
      <div className="cmd-palette" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="cmd-search-row">
          <Search size={15} className="cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            placeholder="Type a command, category, or section..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="icon-close" onClick={onClose} aria-label="Close command palette">
            <X size={14} />
          </button>
        </div>

        <div className="cmd-results">
          {filtered.length === 0 ? (
            <div className="cmd-empty">No matching actions or views found.</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`cmd-item ${idx === activeIdx ? 'cmd-item-active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  item.onSelect();
                  onClose();
                }}
              >
                <span className="cmd-item-left">
                  <span className="cmd-item-icon">{renderIcon(item.icon)}</span>
                  <span className="cmd-item-label">{item.label}</span>
                </span>
                <span className="cmd-item-right">
                  {item.hint && <small>{item.hint}</small>}
                  <span className="cmd-group-tag">{item.group}</span>
                </span>
              </button>
            ))
          )}
        </div>

        <div className="cmd-footer">
          <span>↑↓ Navigate</span>
          <span>↵ Execute</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
};
