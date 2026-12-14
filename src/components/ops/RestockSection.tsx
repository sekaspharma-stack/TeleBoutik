import { useCallback, useEffect, useState } from 'react';
import { Copy, PackageSearch } from 'lucide-react';
import { clearRestockSuggestion, markRestockOrdered, suggestRestock } from '../../db/operations';
import type { RestockRow } from '../../db/operations';
import { errMsg } from './types';
import type { OpsTabProps } from './types';

export default function RestockSection({ store, notify, fail }: Pick<OpsTabProps, 'store' | 'notify' | 'fail'>) {
  const [rows, setRows] = useState<RestockRow[]>([]);
  const load = useCallback(async () => {
    try { setRows(await suggestRestock(store.id)); } catch (e) { fail(errMsg(e, 'Calcul du réassort impossible.')); }
  }, [store.id, fail]);
  useEffect(() => { void load(); }, [load]);

  const open = rows.filter(r => r.status === 'open');
  const ordered = rows.filter(r => r.status === 'ordered');
  const act = async (fn: () => Promise<void>, ok: string) => { try { await fn(); notify(ok); await load(); } catch (e) { fail(errMsg(e, 'Action impossible.')); } };

  const copyList = async () => {
    const text = `Commande ${store.name}\n` + open.map(r => `- ${r.brand} ${r.model}${r.sku ? ` (${r.sku})` : ''} : ${Number(r.suggested_quantity)}`).join('\n');
    try { await navigator.clipboard.writeText(text); notify('Liste copiée : colle-la dans WhatsApp ou un message au fournisseur.'); }
    catch { window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer'); }
  };

  return (
    <div className="card space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
          <PackageSearch className="h-4 w-4 text-primary-600" />
          Réassort suggéré ({open.length})
        </h2>
        {open.length > 0 && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => void copyList()}>
            <Copy className="h-3.5 w-3.5" />
            Copier la liste
          </button>
        )}
      </div>
      {open.length === 0 && <p className="text-sm text-slate-400">Aucun article sous son stock minimum.</p>}
      <div className="space-y-2.5">
        {open.map((r) => (
          <div key={r.id} className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <b className="text-sm text-slate-900">
                {r.brand} {r.model}
              </b>
              <span className="badge-warning tabular-nums">À commander : {Number(r.suggested_quantity)}</span>
            </div>
            <p className="text-xs text-slate-500">
              <span className="font-mono">{r.sku || 'sans SKU'}</span> · stock <span className="tabular-nums font-semibold">{Number(r.current_stock)}</span> / minimum <span className="tabular-nums">{Number(r.minimum_stock)}</span>
              {r.is_serialized ? ' · téléphones' : ''}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button type="button" className="btn-secondary btn-sm" onClick={() => void act(() => markRestockOrdered(r.id), 'Marqué comme commandé.')}>
                Commandé
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void act(() => clearRestockSuggestion(r.id), 'Suggestion ignorée (elle reviendra si le stock reste bas).')}
              >
                Ignorer
              </button>
            </div>
          </div>
        ))}
      </div>
      {ordered.length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Commandes en attente ({ordered.length})</h3>
          <div className="space-y-2">
            {ordered.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="font-medium text-slate-800">
                  {r.brand} {r.model} · <span className="tabular-nums font-semibold">{Number(r.suggested_quantity)}</span>
                </span>
                <button type="button" className="btn-secondary btn-sm" onClick={() => void act(() => clearRestockSuggestion(r.id), 'Réception enregistrée.')}>
                  Reçu
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
