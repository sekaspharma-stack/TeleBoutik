import type { LucideIcon } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { formatNumber } from '../lib/utils';

export interface MoneyCardProps {
  title: string;
  subtitle?: string;
  icon: LucideIcon;
  usd: number;
  cdf: number;
  /** Couleurs de surface sombre exécutive (hexadécimal). */
  from: string;
  to: string;
  footer?: ReactNode;
  className?: string;
  /** Total général en USD (devise principale) = USD + CDF converti au taux. `null` : taux indisponible. */
  grandTotalUsd?: number | null;
  /** Précision affichée sous le total général (ex. taux utilisé). */
  grandTotalNote?: ReactNode;
}

/** Carte exécutive qui regroupe les deux devises (USD + CDF) d'un même indicateur. */
export function MoneyCard({ title, subtitle, icon: Icon, usd, cdf, from, to, footer, className = '', grandTotalUsd, grandTotalNote }: MoneyCardProps) {
  const style = { '--g1': from, '--g2': to } as CSSProperties;
  return (
    <section className={`money-card ${className}`} style={style} aria-label={title}>
      <div className="money-card-head">
        <span className="money-card-icon"><Icon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <p className="money-card-title">{title}</p>
          {subtitle && <p className="money-card-sub truncate">{subtitle}</p>}
        </div>
      </div>
      <div className="money-card-grid">
        <div className="money-card-cell">
          <p className="money-card-cur">USD</p>
          <p className="money-card-amount">$ {formatNumber(usd, 2)}</p>
        </div>
        <div className="money-card-cell">
          <p className="money-card-cur">CDF</p>
          <p className="money-card-amount">{formatNumber(cdf, 0)} <span className="text-[11px] font-semibold opacity-75">FC</span></p>
        </div>
      </div>
      {grandTotalUsd !== undefined && (
        <div className="money-card-cell mt-2 flex flex-col gap-0.5 border-t border-white/15">
          <div className="flex items-baseline justify-between gap-2">
            <p className="money-card-cur">Total équivalent USD</p>
            {grandTotalUsd !== null && <p className="money-card-amount">$ {formatNumber(grandTotalUsd, 2)}</p>}
          </div>
          {grandTotalUsd === null && (
            <p className="text-xs font-medium text-amber-200">Taux USD/CDF non configuré (Paramètres → Finance)</p>
          )}
          {grandTotalNote && <p className="text-[11px] text-white/70">{grandTotalNote}</p>}
        </div>
      )}
      {footer && <div className="money-card-foot">{footer}</div>}
    </section>
  );
}

/** Variante claire (surface hairline) pour les cartes secondaires à deux devises. */
export function SoftMoneyCard({ title, subtitle, icon: Icon, usd, cdf, color, footer, className = '' }: {
  title: string; subtitle?: string; icon: LucideIcon; usd: number; cdf: number; color: string; footer?: ReactNode; className?: string;
}) {
  const style = { '--kc': color } as CSSProperties;
  return (
    <section className={`kpi-card ${className}`} style={style} aria-label={title}>
      <div className="flex items-center gap-2.5">
        <span className="kpi-icon !mb-0"><Icon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-slate-900">{title}</p>
          {subtitle && <p className="kpi-label truncate">{subtitle}</p>}
        </div>
      </div>
      <div className="kpi-cells mt-3">
        <div className="kpi-cell"><p className="money-card-cur">USD</p><p className="money-card-amount">$ {formatNumber(usd, 2)}</p></div>
        <div className="kpi-cell"><p className="money-card-cur">CDF</p><p className="money-card-amount">{formatNumber(cdf, 0)} <span className="text-[11px] font-semibold opacity-70">FC</span></p></div>
      </div>
      {footer && <div className="kpi-label mt-2">{footer}</div>}
    </section>
  );
}

/** Carte indicateur sobre (nombre unique), sans bordure gauche épaisse. */
export function KpiCard({ label, value, icon: Icon, color, hint }: { label: string; value: string; icon: LucideIcon; color: string; hint?: string }) {
  const style = { '--kc': color } as CSSProperties;
  return (
    <div className="kpi-card flex flex-col justify-between" style={style}>
      <div className="flex items-start justify-between gap-2">
        <p className="kpi-label">{label}</p>
        <span className="kpi-icon !mb-0 !h-7 !w-7 shrink-0"><Icon className="h-3.5 w-3.5" /></span>
      </div>
      <div className="mt-2">
        <p className="kpi-value">{value}</p>
        {hint && <p className="mt-1 text-[11px] font-medium text-slate-500">{hint}</p>}
      </div>
    </div>
  );
}
