import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
  scope?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[ErrorBoundary${this.props.scope ? `:${this.props.scope}` : ''}]`, error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleClearCacheAndReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      /* ignore cache cleanup errors */
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-[50vh] items-center justify-center p-4">
        <div className="card w-full max-w-md p-6 text-center space-y-4" role="alert">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-red-50 text-red-600 border border-red-200 dark:bg-red-950/40 dark:border-red-900">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-slate-900">Une erreur d’affichage est survenue</h2>
            <p className="text-sm text-slate-500">
              Vos données locales ne sont pas perdues. Rechargez la page pour reprendre normalement.
            </p>
            {this.state.message && (
              <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 font-mono text-xs text-slate-600 break-words dark:bg-slate-800 dark:text-slate-300">
                {this.state.message}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <button type="button" onClick={this.handleReload} className="btn-primary justify-center">
              <RefreshCw className="h-4 w-4" /> Recharger la page
            </button>
            <button type="button" onClick={() => void this.handleClearCacheAndReload()} className="btn-secondary justify-center">
              Vider le cache et recharger
            </button>
          </div>
        </div>
      </div>
    );
  }
}
