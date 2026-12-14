import { RefreshCw, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSync } from '../context/SyncContext';

/**
 * Barre commune des historiques de ventes de services :
 * résumé du jour, recherche, onglets segmentés par statut et synchronisation manuelle.
 */
export default function ServiceHistoryBar({ search, onSearch, placeholder, filter, onFilter, filters, summary }: {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  filter: string;
  onFilter: (value: string) => void;
  filters: Array<{ value: string; label: string }>;
  summary?: ReactNode;
}) {
  const refreshData = useSync((state) => state.refreshData);
  const isRefreshing = useSync((state) => state.isRefreshing);
  const refreshMessage = useSync((state) => state.refreshMessage);
  return (
    <div className="border-b border-slate-200 px-4 py-3.5 space-y-3">
      {summary && <p className="text-xs font-medium text-slate-600">{summary}</p>}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input type="text" className="input pl-9" value={search} onChange={(e) => onSearch(e.target.value)} placeholder={placeholder} />
        </div>
        <div className="segmented" role="tablist">
          {filters.map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={filter === f.value}
              onClick={() => onFilter(f.value)}
              className="segmented-btn"
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void refreshData()}
          disabled={isRefreshing}
          className="btn-secondary"
          title={refreshMessage || 'Télécharger les dernières ventes de tous les utilisateurs'}
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>
      {refreshMessage && <p className="text-xs text-slate-500" role="status">{refreshMessage}</p>}
    </div>
  );
}
