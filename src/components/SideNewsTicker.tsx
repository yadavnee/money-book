import React, { useState } from 'react';
import { Newspaper, ArrowUpRight, ChevronLeft, ChevronRight, RefreshCw, TrendingUp } from 'lucide-react';
import type { IndiaNewsItem, IndiaNewsPayload } from '../types';

interface SideNewsTickerProps {
  news: IndiaNewsPayload | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenFullPage: (article?: IndiaNewsItem) => void;
}

function formatRelativeTime(iso: string): string {
  const diffMin = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export const SideNewsTicker: React.FC<SideNewsTickerProps> = ({
  news,
  loading,
  onRefresh,
  onOpenFullPage,
}) => {
  const [expanded, setExpanded] = useState(false);

  const usdInr = news?.fx?.quotes?.find((q) => q.pair.includes('USD'));
  const eurInr = news?.fx?.quotes?.find((q) => q.pair.includes('EUR'));
  const topHeadline = news?.articles?.[0];

  if (!expanded) {
    return (
      <div className="side-wire-collapsed">
        <button
          type="button"
          className="side-wire-pill"
          onClick={() => setExpanded(true)}
          title="Open live India economy & Rupee wire"
        >
          <span className="live-dot" />
          <div className="side-wire-pill-text">
            <strong>India Wire</strong>
            <small>{usdInr ? `USD/INR ₹${usdInr.rate.toFixed(2)}` : 'Live Economy'}</small>
          </div>
          <ChevronLeft size={14} />
        </button>
      </div>
    );
  }

  return (
    <aside className="side-wire-drawer" aria-label="Live India Economy Feed">
      <div className="side-wire-head">
        <div className="side-wire-title">
          <span className="live-dot" />
          <span>India Economy Wire</span>
        </div>
        <div className="side-wire-controls">
          <button type="button" className="icon-btn-xs" onClick={onRefresh} title="Refresh live feeds">
            <RefreshCw size={12} className={loading ? 'spin' : ''} />
          </button>
          <button type="button" className="icon-btn-xs" onClick={() => setExpanded(false)} title="Collapse side panel">
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* Live Rupee FX Strip */}
      <div className="side-fx-strip">
        <div>
          <span>USD / INR</span>
          <strong>{usdInr ? `₹${usdInr.rate.toFixed(2)}` : '₹92.55'}</strong>
        </div>
        <div>
          <span>EUR / INR</span>
          <strong>{eurInr ? `₹${eurInr.rate.toFixed(2)}` : '₹99.85'}</strong>
        </div>
      </div>

      {topHeadline && (
        <div className="side-lead-tag">
          <TrendingUp size={11} />
          <span>{topHeadline.category}</span>
        </div>
      )}

      <div className="side-wire-list">
        {(news?.articles || []).slice(0, 6).map((item) => (
          <button
            key={item.id}
            type="button"
            className="side-wire-item"
            onClick={() => onOpenFullPage(item)}
          >
            <div className="side-wire-meta">
              <span>{item.source}</span>
              <span>{formatRelativeTime(item.publishedAt)}</span>
            </div>
            <strong>{item.title}</strong>
          </button>
        ))}
        {(!news || news.articles.length === 0) && (
          <div className="empty-state">Fetching Reserve Bank &amp; economy headlines...</div>
        )}
      </div>

      <button type="button" className="side-wire-footer-btn" onClick={() => onOpenFullPage()}>
        <Newspaper size={13} />
        <span>Open Full India News Desk</span>
        <ArrowUpRight size={13} />
      </button>
    </aside>
  );
};
