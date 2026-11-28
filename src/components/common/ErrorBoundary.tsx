import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  sectionLabel?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|chunkloaderror|loading chunk \d+ failed/i.test(
    msg
  );
}

const CHUNK_RELOAD_STORAGE_KEY = 'prunelle_chunk_reload_at';

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : 'Une erreur technique inattendue est survenue.';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  componentDidCatch(error: unknown) {
    // Keep non-intrusive diagnostic trace without breaking UI
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[PRUNELLE ErrorBoundary]', this.props.sectionLabel || 'app', error);
    }
  }

  private handleRetry = () => {
    if (typeof window !== 'undefined' && isChunkLoadError(this.state.errorMessage)) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    if (this.props.compact) {
      return (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-4 text-center bg-[#FAF9FA] dark:bg-[#121016] text-[#171419] dark:text-[#F4F1F6]">
          <AlertTriangle className="w-5 h-5 text-amber-500" />
          <p className="text-xs font-medium">
            {this.props.sectionLabel
              ? `Module ${this.props.sectionLabel} momentanément indisponible.`
              : 'Ce module a rencontré un souci.'}
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6B2D5C] text-white text-xs font-medium hover:bg-[#5A244D]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Réessayer
          </button>
        </div>
      );
    }

    return (
      <div className="min-h-[240px] h-full w-full flex flex-col items-center justify-center p-6 text-center bg-[#FAF9FA] dark:bg-[#0E0D11] text-[#171419] dark:text-[#F4F1F6]">
        <div className="max-w-sm rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#181520] p-5 shadow-lg space-y-3">
          <div className="w-11 h-11 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-base font-bold">
              {this.props.sectionLabel
                ? `Reprise de ${this.props.sectionLabel}`
                : 'PRUNELLE a protégé votre session'}
            </h3>
            <p className="text-xs text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
              Vos discussions et paramètres restent enregistrés localement.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Réessayer
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[38px] px-4 rounded-xl border border-black/10 dark:border-white/10 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/5"
            >
              Actualiser
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await importer();
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 450));
      try {
        return await importer();
      } catch (secondErr) {
        if (typeof window !== 'undefined' && isChunkLoadError(secondErr || firstErr)) {
          try {
            const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY) || '0');
            const now = Date.now();
            if (!lastReload || now - lastReload > 12_000) {
              sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
              window.location.reload();
              return await new Promise<{ default: T }>(() => {});
            }
          } catch {
            // Fall through to throwing original error if sessionStorage blocked
          }
        }
        throw firstErr;
      }
    }
  });
}
