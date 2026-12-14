import { WifiOff, CloudUpload, RefreshCw, Check } from 'lucide-react';
import { useSync } from '../context/SyncContext';

export default function SyncStatusBar() {
  const { isOnline, pendingCount, isSyncing, progress, lastSyncResult, triggerSync } = useSync();

  const showBar = !isOnline || pendingCount > 0 || isSyncing;
  if (!showBar) return null;

  return (
    <div
      role="status"
      className={`fixed top-0 left-0 right-0 z-50 flex h-7 items-center justify-center gap-2 px-4 text-center text-xs font-semibold ${
        isSyncing
          ? 'bg-ink-900 text-primary-200 border-b border-primary-500/30'
          : isOnline
          ? 'bg-primary-700 text-white'
          : 'bg-amber-500 text-ink-950'
      }`}
    >
      {isSyncing ? (
        <>
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-primary-300" />
          <span>Synchronisation en cours…</span>
          {progress.total > 0 && (
            <span className="font-mono text-[11px]">{progress.completed}/{progress.total} ({Math.round((progress.completed / progress.total) * 100)}%)</span>
          )}
          {progress.current && <span className="hidden md:inline opacity-75">{progress.current}</span>}
        </>
      ) : isOnline ? (
        <>
          {pendingCount > 0 ? (
            <>
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{pendingCount} opération(s) en attente d’envoi</span>
              <button
                type="button"
                onClick={triggerSync}
                className="ml-1 inline-flex items-center gap-1 rounded bg-white/15 px-2 py-0.5 text-[11px] hover:bg-white/25 active:bg-white/35"
              >
                <RefreshCw className="w-3 h-3" />
                Synchroniser
              </button>
            </>
          ) : (
            <>
              <Check className="w-3.5 h-3.5" />
              <span>Tout est synchronisé</span>
            </>
          )}
        </>
      ) : (
        <>
          <WifiOff className="w-3.5 h-3.5" />
          <span>Hors ligne — {pendingCount > 0 ? `${pendingCount} opération(s) en attente` : 'mode local actif'}</span>
        </>
      )}

      {lastSyncResult && !isSyncing && (
        <span className="hidden sm:inline text-[11px] opacity-80">
          {lastSyncResult.synced > 0 && ` · ${lastSyncResult.synced} envoyé(s)`}
          {lastSyncResult.failed > 0 && ` · ${lastSyncResult.failed} échec(s)`}
        </span>
      )}
      {lastSyncResult?.errors && lastSyncResult.errors.length > 0 && !isSyncing && (
        <span title={lastSyncResult.errors.join('\n')} className="hidden lg:inline max-w-xs truncate opacity-85">
          · {lastSyncResult.errors[0]}
        </span>
      )}
    </div>
  );
}
