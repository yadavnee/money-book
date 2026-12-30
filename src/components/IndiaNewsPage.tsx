import React, { useMemo, useState } from 'react';
import {
  Newspaper,
  ArrowUpRight,
  RefreshCw,
  Search,
  ArrowLeft,
  Clock,
  ExternalLink,
} from 'lucide-react';
import type { IndiaNewsItem, IndiaNewsPayload } from '../types';

interface IndiaNewsPageProps {
  news: IndiaNewsPayload | null;
  loading: boolean;
  selectedArticle: IndiaNewsItem | null;
  onSelectArticle: (item: IndiaNewsItem | null) => void;
  onRefresh: () => void;
  onBackToTreasury: () => void;
}

const NEWS_CATEGORIES = ['All', 'Rupee & FX', 'RBI & Policy', 'Macro & GDP', 'Markets & Tax', 'Trade & Policy'];

function formatArticleDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Latest';
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const IndiaNewsPage: React.FC<IndiaNewsPageProps> = ({
  news,
  loading,
  selectedArticle,
  onSelectArticle,
  onRefresh,
  onBackToTreasury,
}) => {
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');

  const filteredArticles = useMemo(() => {
    const list = news?.articles || [];
    return list.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.source.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [news?.articles, category, query]);

  const activeArticle = selectedArticle || filteredArticles[0] || null;

  return (
    <main className="news-page-shell">
      <div className="news-page-inner">
        {/* Top Action & Return Bar */}
        <div className="news-topbar">
          <button type="button" className="btn-mini" onClick={onBackToTreasury}>
            <ArrowLeft size={13} />
            <span>Back to Treasury</span>
          </button>

          <div className="news-status-meta">
            <span className="live-dot" />
            <span>{news?.live ? 'Live API Feed Connected' : 'Indicative Feed'}</span>
            {news?.fetchedAt && <small>Updated {formatArticleDate(news.fetchedAt)}</small>}
            <button type="button" className="btn-mini" onClick={onRefresh} disabled={loading}>
              <RefreshCw size={12} className={loading ? 'spin' : ''} />
              <span>{loading ? 'Refreshing...' : 'Refresh Feed'}</span>
            </button>
          </div>
        </div>

        <header className="news-page-header">
          <div>
            <span className="section-index">Macro &amp; Currency Desk</span>
            <h1 className="news-page-title">India Economy &amp; Rupee Intelligence</h1>
            <p className="section-body">
              Real-time macroeconomic headlines, Reserve Bank policy updates, and live INR currency exchange rates streamed directly to Lombard.
            </p>
          </div>
        </header>

        {/* Live INR Exchange Rate Strip with 7D Sparklines */}
        <section className="fx-board-grid" aria-label="Live Indian Rupee FX Rates">
          {(news?.fx?.quotes || []).map((q) => {
            const pts = q.history && q.history.length >= 2 ? q.history : [q.rate * 0.997, q.rate * 0.999, q.rate];
            const minV = Math.min(...pts);
            const maxV = Math.max(...pts);
            const span = Math.max(0.01, maxV - minV);
            const sparkCoords = pts.map((v, i) => {
              const x = (i / Math.max(1, pts.length - 1)) * 96;
              const y = 24 - ((v - minV) / span) * 18;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            });
            const pct = q.changePct ?? 0;
            const up = pct >= 0;
            return (
              <div key={q.pair} className="fx-card">
                <div className="fx-card-top">
                  <span>{q.pair}</span>
                  <span className={`fx-delta-pill ${up ? 'fx-delta-up' : 'fx-delta-down'}`}>
                    {up ? '+' : ''}
                    {pct.toFixed(2)}%
                  </span>
                </div>
                <div className="fx-main-row">
                  <strong>₹{q.rate.toFixed(2)}</strong>
                  <svg viewBox="0 0 96 28" className="fx-spark-svg" aria-hidden="true">
                    <polyline
                      fill="none"
                      stroke={up ? '#10b981' : '#f43f5e'}
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={sparkCoords.join(' ')}
                    />
                  </svg>
                </div>
                <small>
                  {q.unit} · {q.deltaLabel}
                </small>
              </div>
            );
          })}
        </section>

        {/* Filter & Search Toolbar */}
        <div className="news-filter-bar">
          <div className="news-cat-pills">
            {NEWS_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`cat-chip ${category === cat ? 'cat-chip-active' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="news-search-box">
            <Search size={13} />
            <input
              type="text"
              placeholder="Search Rupee, RBI, GDP, tax..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        {/* Split Reader + Live Feed Grid */}
        <div className="news-workspace-grid">
          <div className="news-feed-column">
            {filteredArticles.length === 0 ? (
              <div className="glass-card empty-state">No economic headlines match the current filter.</div>
            ) : (
              filteredArticles.map((item) => {
                const isActive = activeArticle?.id === item.id;
                return (
                  <article
                    key={item.id}
                    className={`news-list-card ${isActive ? 'news-list-card-active' : ''}`}
                    onClick={() => onSelectArticle(item)}
                  >
                    <div className="news-card-meta">
                      <span className="news-cat-tag">{item.category}</span>
                      <span>{item.source}</span>
                      <span>
                        <Clock size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                        {formatArticleDate(item.publishedAt)}
                      </span>
                    </div>
                    <h3>{item.title}</h3>
                    <p>{item.summary}</p>
                    <div className="news-card-actions">
                      <span className="news-select-hint">Inspect Brief →</span>
                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="news-external-link"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span>Original Source</span>
                        <ExternalLink size={11} />
                      </a>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          <aside className="news-reader-pane">
            {activeArticle ? (
              <div className="glass-card news-reader-card">
                <div className="card-header">
                  <div className="card-title-row">
                    <Newspaper size={15} className="accent-icon" />
                    <h3>Briefing Preview</h3>
                  </div>
                  <span className="news-cat-tag">{activeArticle.category}</span>
                </div>

                <div className="news-reader-source">
                  <strong>{activeArticle.source}</strong> · {formatArticleDate(activeArticle.publishedAt)}
                </div>

                <h2 className="news-reader-headline">{activeArticle.title}</h2>
                <p className="news-reader-summary">{activeArticle.summary}</p>

                <div className="news-reader-fx-note">
                  <span>Reference Spot Rate at Briefing</span>
                  <strong>
                    USD/INR ₹{(news?.fx?.quotes?.[0]?.rate ?? 92.55).toFixed(2)}
                  </strong>
                </div>

                <a
                  href={activeArticle.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary news-read-full-btn"
                >
                  <span>Read Full Article on {activeArticle.source}</span>
                  <ArrowUpRight size={14} />
                </a>
              </div>
            ) : (
              <div className="glass-card empty-state">Select a headline to inspect details and external source link.</div>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
};
